#include "FileRegion.hpp"

#include <fcntl.h>
#include <unistd.h>
#include <zlib.h>

#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <memory>

namespace lnreader::restore {

namespace {

// One buffer pair per thread, reused for each file it reads.
constexpr size_t INPUT_SIZE = 128 * 1024;
constexpr size_t OUTPUT_SIZE = 256 * 1024;

struct Buffers {
  char input[INPUT_SIZE];
  char output[OUTPUT_SIZE];
};

Buffers& threadBuffers() {
  thread_local const std::unique_ptr<Buffers> buffers(new Buffers);
  return *buffers;
}

struct Inflater {
  z_stream stream{};
  Inflater() {
    if (inflateInit2(&stream, -MAX_WBITS) != Z_OK) throw FileError("Could not start inflating");
  }
  ~Inflater() { inflateEnd(&stream); }
  Inflater(const Inflater&) = delete;
  Inflater& operator=(const Inflater&) = delete;
};

[[noreturn]] void failWithErrno(const char* what) {
  throw FileError(std::string(what) + ": " + std::strerror(errno));
}

} // namespace

void FileRegion::stream(const Sink& sink) const {
  Buffers& buffers = threadBuffers();
  int64_t position = offset;
  int64_t remaining = storedSize;
  int64_t total = 0;
  uLong actualCrc = crc32(0, nullptr, 0);

  const auto fill = [&]() -> size_t {
    const size_t wanted = static_cast<size_t>(std::min<int64_t>(remaining, INPUT_SIZE));
    if (wanted == 0) return 0;
    ssize_t count;
    do {
      count = pread64(descriptor, buffers.input, wanted, position);
    } while (count < 0 && errno == EINTR);
    if (count < 0) failWithErrno("Could not read the backup");
    if (count == 0) throw FileError("Unexpected end of file");
    position += count;
    remaining -= count;
    return static_cast<size_t>(count);
  };
  const auto emit = [&](const char* data, size_t count) {
    total += static_cast<int64_t>(count);
    if (total > size) throw FileError("A file is larger than its recorded size");
    if (crc >= 0) {
      actualCrc = crc32(actualCrc, reinterpret_cast<const Bytef*>(data), static_cast<uInt>(count));
    }
    sink(data, count);
  };

  if (isDeflated) {
    Inflater inflater;
    z_stream& z = inflater.stream;
    bool paddingSent = false;
    int status = Z_OK;
    size_t count = 0;
    while (status != Z_STREAM_END) {
      // A full output buffer means there may be more to come without input.
      if (z.avail_in == 0 && count < OUTPUT_SIZE) {
        size_t filled = fill();
        if (filled == 0) {
          // A raw stream may need one byte past its end, as in SeekableZip.
          if (paddingSent) throw FileError("Unexpected end of file");
          paddingSent = true;
          buffers.input[0] = 0;
          filled = 1;
        }
        z.next_in = reinterpret_cast<Bytef*>(buffers.input);
        z.avail_in = static_cast<uInt>(filled);
      }
      z.next_out = reinterpret_cast<Bytef*>(buffers.output);
      z.avail_out = OUTPUT_SIZE;
      status = inflate(&z, Z_NO_FLUSH);
      if (status != Z_OK && status != Z_STREAM_END && status != Z_BUF_ERROR) {
        throw FileError("A file's compressed data is damaged");
      }
      count = OUTPUT_SIZE - z.avail_out;
      if (count > 0) emit(buffers.output, count);
    }
  } else {
    while (const size_t count = fill()) emit(buffers.input, count);
  }

  if (total != size) throw FileError("A file is shorter than its recorded size");
  if (crc >= 0 && actualCrc != static_cast<uLong>(crc)) throw FileError("CRC-32 mismatch");
}

std::string FileRegion::read() const {
  std::string text;
  text.reserve(static_cast<size_t>(size));
  stream([&](const char* data, size_t count) { text.append(data, count); });
  return text;
}

void FileRegion::extract(const std::string& temporary, const std::string& destination) const {
  const int output = open(temporary.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
  if (output < 0) failWithErrno("Could not create a file");
  bool isOpen = true;
  try {
    stream([&](const char* data, size_t count) {
      while (count > 0) {
        const ssize_t written = write(output, data, count);
        if (written < 0) {
          if (errno == EINTR) continue;
          failWithErrno("Could not write a file");
        }
        data += written;
        count -= static_cast<size_t>(written);
      }
    });
    isOpen = false;
    if (close(output) != 0) failWithErrno("Could not write a file");
    if (rename(temporary.c_str(), destination.c_str()) != 0) failWithErrno("Could not replace a file");
  } catch (...) {
    if (isOpen) close(output);
    unlink(temporary.c_str());
    throw;
  }
}

} // namespace lnreader::restore
