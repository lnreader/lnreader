#include "JsonReader.hpp"

#include <cstdlib>
#include <string>

namespace lnreader::restore {

bool isValidUtf8(const char* data, size_t size) {
  const auto* p = reinterpret_cast<const uint8_t*>(data);
  const auto* end = p + size;
  while (p < end) {
    if (end - p >= 8) {
      uint64_t chunk;
      std::memcpy(&chunk, p, sizeof chunk);
      if ((chunk & 0x8080808080808080ULL) == 0) {
        p += 8;
        continue;
      }
    }
    const uint8_t lead = *p;
    if (lead < 0x80) {
      p++;
      continue;
    }
    int extra;
    uint8_t low = 0x80;
    uint8_t high = 0xBF;
    if (lead >= 0xC2 && lead <= 0xDF) {
      extra = 1;
    } else if (lead >= 0xE0 && lead <= 0xEF) {
      extra = 2;
      if (lead == 0xE0) low = 0xA0;
      if (lead == 0xED) high = 0x9F;
    } else if (lead >= 0xF0 && lead <= 0xF4) {
      extra = 3;
      if (lead == 0xF0) low = 0x90;
      if (lead == 0xF4) high = 0x8F;
    } else {
      return false;
    }
    if (end - p <= extra || p[1] < low || p[1] > high) return false;
    for (int i = 2; i <= extra; i++) {
      if ((p[i] & 0xC0) != 0x80) return false;
    }
    p += extra + 1;
  }
  return true;
}

void JsonReader::skipWhitespace() {
  while (cursor < end &&
         (*cursor == ' ' || *cursor == '\n' || *cursor == '\r' || *cursor == '\t')) {
    cursor++;
  }
}

char JsonReader::peek() {
  skipWhitespace();
  return cursor < end ? *cursor : '\0';
}

bool JsonReader::consume(char expected) {
  skipWhitespace();
  if (cursor < end && *cursor == expected) {
    cursor++;
    return true;
  }
  return false;
}

void JsonReader::expect(char expected) {
  if (!consume(expected)) fail();
}

void JsonReader::expectEnd() {
  skipWhitespace();
  if (cursor != end) fail();
}

uint32_t JsonReader::readHex4() {
  if (end - cursor < 4) fail();
  uint32_t value = 0;
  for (int i = 0; i < 4; i++) {
    const char c = *cursor++;
    value <<= 4;
    if (c >= '0' && c <= '9') {
      value |= c - '0';
    } else if (c >= 'a' && c <= 'f') {
      value |= c - 'a' + 10;
    } else if (c >= 'A' && c <= 'F') {
      value |= c - 'A' + 10;
    } else {
      fail();
    }
  }
  return value;
}

// Reads the escape after a backslash. An escape is never shorter than the
// UTF-8 it stands for, so writing never overtakes reading.
char* JsonReader::readEscape(char* out) {
  if (cursor >= end) fail();
  switch (*cursor++) {
    case '"': *out++ = '"'; return out;
    case '\\': *out++ = '\\'; return out;
    case '/': *out++ = '/'; return out;
    case 'b': *out++ = '\b'; return out;
    case 'f': *out++ = '\f'; return out;
    case 'n': *out++ = '\n'; return out;
    case 'r': *out++ = '\r'; return out;
    case 't': *out++ = '\t'; return out;
    case 'u': break;
    default: fail();
  }
  uint32_t code = readHex4();
  if (code >= 0xD800 && code <= 0xDFFF) {
    char* const afterFirst = cursor;
    uint32_t low = 0;
    if (code < 0xDC00 && end - cursor >= 6 && cursor[0] == '\\' && cursor[1] == 'u') {
      cursor += 2;
      low = readHex4();
    }
    if (low >= 0xDC00 && low <= 0xDFFF) {
      code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
    } else {
      // Hermes hands an unpaired surrogate to native code as U+FFFD.
      cursor = afterFirst;
      code = 0xFFFD;
    }
  }
  if (code < 0x80) {
    *out++ = static_cast<char>(code);
  } else if (code < 0x800) {
    *out++ = static_cast<char>(0xC0 | (code >> 6));
    *out++ = static_cast<char>(0x80 | (code & 0x3F));
  } else if (code < 0x10000) {
    *out++ = static_cast<char>(0xE0 | (code >> 12));
    *out++ = static_cast<char>(0x80 | ((code >> 6) & 0x3F));
    *out++ = static_cast<char>(0x80 | (code & 0x3F));
  } else {
    *out++ = static_cast<char>(0xF0 | (code >> 18));
    *out++ = static_cast<char>(0x80 | ((code >> 12) & 0x3F));
    *out++ = static_cast<char>(0x80 | ((code >> 6) & 0x3F));
    *out++ = static_cast<char>(0x80 | (code & 0x3F));
  }
  return out;
}

std::string_view JsonReader::readString() {
  expect('"');
  char* const start = cursor;
  const auto isPlain = [](char c) {
    return c != '"' && c != '\\' && static_cast<uint8_t>(c) >= 0x20;
  };
  while (cursor < end && isPlain(*cursor)) cursor++;
  char* out = cursor;
  while (cursor < end && *cursor != '"') {
    if (*cursor == '\\') {
      cursor++;
      out = readEscape(out);
    } else if (static_cast<uint8_t>(*cursor) < 0x20) {
      fail();
    } else {
      *out++ = *cursor++;
    }
  }
  if (cursor >= end) fail();
  cursor++;
  return {start, static_cast<size_t>(out - start)};
}

JsonValue JsonReader::readNumber() {
  const auto isDigit = [this] { return cursor < end && *cursor >= '0' && *cursor <= '9'; };
  const auto skipDigits = [&] {
    if (!isDigit()) fail();
    while (isDigit()) cursor++;
  };
  char* const start = cursor;
  const bool negative = *cursor == '-';
  if (negative) cursor++;
  char* const digits = cursor;
  if (cursor < end && *cursor == '0') {
    cursor++;
  } else {
    skipDigits();
  }
  const auto digitCount = cursor - digits;
  bool isInteger = true;
  if (cursor < end && *cursor == '.') {
    isInteger = false;
    cursor++;
    skipDigits();
  }
  if (cursor < end && (*cursor == 'e' || *cursor == 'E')) {
    isInteger = false;
    cursor++;
    if (cursor < end && (*cursor == '+' || *cursor == '-')) cursor++;
    skipDigits();
  }
  JsonValue value;
  value.kind = JsonValue::Kind::Number;
  if (isInteger && digitCount <= 15) {
    int64_t whole = 0;
    for (char* c = digits; c < cursor; c++) whole = whole * 10 + (*c - '0');
    value.number = negative ? -static_cast<double>(whole) : static_cast<double>(whole);
  } else {
    // The buffer is not NUL-terminated.
    value.number = std::strtod(std::string(start, cursor).c_str(), nullptr);
  }
  return value;
}

JsonValue JsonReader::readLiteral(const char* literal, JsonValue::Kind kind) {
  const size_t length = std::strlen(literal);
  if (static_cast<size_t>(end - cursor) < length || std::memcmp(cursor, literal, length) != 0) {
    fail();
  }
  cursor += length;
  JsonValue value;
  value.kind = kind;
  return value;
}

JsonValue JsonReader::readValue(int depth) {
  switch (peek()) {
    case '"': return JsonValue::ofString(readString());
    case 't': return readLiteral("true", JsonValue::Kind::True);
    case 'f': return readLiteral("false", JsonValue::Kind::False);
    case 'n': return readLiteral("null", JsonValue::Kind::Null);
    case '{':
    case '[': {
      if (depth >= MAX_DEPTH) fail();
      if (*cursor == '{') {
        readObject([&](std::string_view) { readValue(depth + 1); });
      } else {
        readArray([&] { readValue(depth + 1); });
      }
      JsonValue value;
      value.kind = JsonValue::Kind::Container;
      return value;
    }
    default:
      if (cursor < end && (*cursor == '-' || (*cursor >= '0' && *cursor <= '9'))) {
        return readNumber();
      }
      fail();
  }
}

} // namespace lnreader::restore
