#pragma once

#include <cstdint>
#include <functional>
#include <stdexcept>
#include <string>

namespace lnreader::restore {

struct FileError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/**
 * One file of a backup: a zip entry's data, or a whole file on its own. Reads
 * are positional, so several threads can read from one descriptor.
 */
struct FileRegion {
  int descriptor;
  int64_t offset;
  /** Bytes at `offset`; inflated they are `size` bytes. */
  int64_t storedSize;
  int64_t size;
  bool isDeflated;
  /** CRC-32 of the inflated bytes, or -1 when nothing recorded it. */
  int64_t crc;

  /** Throws unless the data has the recorded length and CRC-32. */
  std::string read() const;
  /**
   * Writes the data to a new file at `temporary` and renames it to
   * `destination`, which keeps what it had if anything fails.
   */
  void extract(const std::string& temporary, const std::string& destination) const;

private:
  using Sink = std::function<void(const char* data, size_t size)>;
  void stream(const Sink& sink) const;
};

} // namespace lnreader::restore
