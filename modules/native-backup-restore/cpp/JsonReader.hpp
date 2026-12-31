#pragma once

#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string_view>

namespace lnreader::restore {

struct JsonValue {
  enum class Kind : uint8_t { Missing, Null, False, True, Number, String, Container };

  Kind kind = Kind::Missing;
  uint32_t length = 0;
  union {
    double number;
    const char* text;
  };

  JsonValue() : number(0) {}

  bool isMissing() const { return kind == Kind::Missing; }
  bool isNullish() const { return kind == Kind::Missing || kind == Kind::Null; }
  bool isString() const { return kind == Kind::String; }
  std::string_view string() const { return {text, length}; }

  static JsonValue ofString(std::string_view value) {
    JsonValue result;
    result.kind = Kind::String;
    result.length = static_cast<uint32_t>(value.size());
    result.text = value.data();
    return result;
  }
};

struct JsonError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

bool isValidUtf8(const char* data, size_t size);

/**
 * Pull parser that accepts what JSON.parse accepts. Strings are unescaped in
 * place, so the values it returns point into the buffer it was given, which
 * must hold valid UTF-8 and outlive them.
 */
class JsonReader {
public:
  JsonReader(char* begin, char* end) : cursor(begin), end(end) {}

  /** Calls `onMember(key)` for each member; it must read the value. */
  template <typename OnMember> void readObject(OnMember onMember) {
    expect('{');
    if (consume('}')) return;
    do {
      std::string_view key = readString();
      expect(':');
      onMember(key);
    } while (consume(','));
    expect('}');
  }

  /** Calls `onElement()` for each element; it must read the value. */
  template <typename OnElement> void readArray(OnElement onElement) {
    expect('[');
    if (consume(']')) return;
    do {
      onElement();
    } while (consume(','));
    expect(']');
  }

  /** Reads any value. Objects and arrays are checked and skipped. */
  JsonValue readValue() { return readValue(0); }
  std::string_view readString();
  /** The next value's first character, or 0 at the end. */
  char peek();
  void expectEnd();

private:
  static constexpr int MAX_DEPTH = 512;

  char* cursor;
  char* end;

  [[noreturn]] static void fail() { throw JsonError("Invalid JSON"); }
  void skipWhitespace();
  bool consume(char expected);
  void expect(char expected);
  uint32_t readHex4();
  char* readEscape(char* out);
  JsonValue readNumber();
  JsonValue readLiteral(const char* literal, JsonValue::Kind kind);
  JsonValue readValue(int depth);
};

} // namespace lnreader::restore
