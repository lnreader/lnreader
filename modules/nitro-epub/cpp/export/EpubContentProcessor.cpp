#include "EpubContentProcessor.hpp"

#include "../pugixml.hpp"

#include <algorithm>
#include <cctype>
#include <fstream>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>

namespace margelo::nitro::nitroepub {
namespace {

std::string readTextFile(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    throw std::runtime_error("Unable to read downloaded chapter " +
                             path.string());
  }
  return std::string(std::istreambuf_iterator<char>(input),
                     std::istreambuf_iterator<char>());
}

std::string lowercase(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](char character) {
    return static_cast<char>(
        std::tolower(static_cast<unsigned char>(character)));
  });
  return value;
}

int hexValue(char character) {
  if (character >= '0' && character <= '9') {
    return character - '0';
  }
  character = static_cast<char>(std::tolower(
      static_cast<unsigned char>(character)));
  if (character >= 'a' && character <= 'f') {
    return character - 'a' + 10;
  }
  return -1;
}

std::string percentDecode(const std::string& value) {
  std::string decoded;
  decoded.reserve(value.size());
  for (std::size_t index = 0; index < value.size(); ++index) {
    if (value[index] == '%' && index + 2 < value.size()) {
      const int high = hexValue(value[index + 1]);
      const int low = hexValue(value[index + 2]);
      if (high >= 0 && low >= 0) {
        decoded += static_cast<char>((high << 4) | low);
        index += 2;
        continue;
      }
    }
    decoded += value[index];
  }
  return decoded;
}

std::string extractBody(std::string html) {
  html = std::regex_replace(
      html, std::regex(R"(<!doctype[^>]*>)", std::regex::icase), "");
  const std::regex bodyPattern(
      R"(<body\b[^>]*>([^]*?)</body\s*>)",
      std::regex::icase);
  std::smatch match;
  if (std::regex_search(html, match, bodyPattern)) {
    return match[1].str();
  }
  return html;
}

bool isHtmlSpace(char character) {
  return character == ' ' || character == '\t' || character == '\n' ||
         character == '\r' || character == '\f';
}

bool isAsciiLetter(char character) {
  return (character >= 'a' && character <= 'z') ||
         (character >= 'A' && character <= 'Z');
}

bool isAsciiDigit(char character) {
  return character >= '0' && character <= '9';
}

bool isNameStartChar(char character) {
  return isAsciiLetter(character) || character == '_' ||
         static_cast<unsigned char>(character) >= 0x80;
}

bool isNameChar(char character) {
  return isNameStartChar(character) || isAsciiDigit(character) ||
         character == '-' || character == '.';
}

bool isNcName(std::string_view name) {
  return !name.empty() && isNameStartChar(name.front()) &&
         std::all_of(name.begin() + 1, name.end(), isNameChar);
}

// HTML allows tag and attribute names that XML rejects (text such as
// "<Skill acquired: x>" becomes an element with attributes like "x>"), and
// the chapter is embedded in a namespace-aware XHTML document, so a prefix
// must also be bound.
bool isXmlName(std::string_view name,
               const std::unordered_set<std::string>& prefixes) {
  const std::size_t separator = name.find(':');
  if (separator == std::string_view::npos) {
    return isNcName(name);
  }
  const std::string_view prefix = name.substr(0, separator);
  return isNcName(prefix) && isNcName(name.substr(separator + 1)) &&
         prefixes.contains(std::string(prefix));
}

// Element names always start with an ASCII letter, so replacing the other
// invalid characters is enough to make them valid.
std::string toXmlElementName(const std::string& name,
                             const std::unordered_set<std::string>& prefixes) {
  if (isXmlName(name, prefixes)) {
    return name;
  }
  std::string sanitized = name;
  for (char& character : sanitized) {
    if (!isNameChar(character)) {
      character = '-';
    }
  }
  return sanitized;
}

bool startsWithAt(const std::string& value, std::size_t position,
                  std::string_view prefix) {
  return value.compare(position, prefix.size(), prefix) == 0;
}

std::size_t findIgnoringCase(const std::string& haystack,
                             const std::string& lowercaseNeedle,
                             std::size_t position) {
  const auto match = std::search(
      haystack.begin() + static_cast<std::ptrdiff_t>(position), haystack.end(),
      lowercaseNeedle.begin(), lowercaseNeedle.end(),
      [](char left, char right) {
        return std::tolower(static_cast<unsigned char>(left)) == right;
      });
  return match == haystack.end()
             ? std::string::npos
             : static_cast<std::size_t>(match - haystack.begin());
}

std::size_t characterReferenceLength(std::string_view text) {
  std::size_t index = 1;
  if (index < text.size() && text[index] == '#') {
    ++index;
    const bool hexadecimal =
        index < text.size() && (text[index] == 'x' || text[index] == 'X');
    index += hexadecimal ? 1 : 0;
    const std::size_t digitsStart = index;
    while (index < text.size() &&
           (hexadecimal ? hexValue(text[index]) >= 0
                        : isAsciiDigit(text[index]))) {
      ++index;
    }
    return index > digitsStart && index < text.size() && text[index] == ';'
               ? index + 1
               : 0;
  }
  while (index < text.size() &&
         (isAsciiLetter(text[index]) || isAsciiDigit(text[index]))) {
    ++index;
  }
  return index > 1 && index < text.size() && text[index] == ';' ? index + 1
                                                                 : 0;
}

void appendEscaped(std::string& output, std::string_view text,
                   bool inAttribute) {
  static const std::unordered_set<std::string_view> xmlEntities = {
      "&amp;", "&apos;", "&gt;", "&lt;", "&quot;"};
  for (std::size_t index = 0; index < text.size(); ++index) {
    const char character = text[index];
    if (character == '&') {
      const std::size_t length = characterReferenceLength(text.substr(index));
      const std::string_view reference = text.substr(index, length);
      if (length > 0 &&
          (reference[1] == '#' || xmlEntities.contains(reference))) {
        output.append(reference);
        index += length - 1;
      } else if (reference == "&nbsp;") {
        output += "&#160;";
        index += length - 1;
      } else {
        output += "&amp;";
      }
    } else if (character == '<') {
      output += "&lt;";
    } else if (character == '"' && inAttribute) {
      output += "&quot;";
    } else {
      output += character;
    }
  }
}

void appendRawText(std::string& output, std::string_view text) {
  constexpr std::string_view CDATA_START = "<![CDATA[";
  constexpr std::string_view CDATA_END = "]]>";
  std::size_t cursor = 0;
  while (cursor < text.size()) {
    const std::size_t start = text.find(CDATA_START, cursor);
    const std::size_t end = start == std::string_view::npos
                                ? std::string_view::npos
                                : text.find(CDATA_END, start);
    if (end == std::string_view::npos) {
      break;
    }
    appendEscaped(output, text.substr(cursor, start - cursor), false);
    output.append(text.substr(start, end + CDATA_END.size() - start));
    cursor = end + CDATA_END.size();
  }
  appendEscaped(output, text.substr(cursor), false);
}

struct OpenElement {
  std::string name;
  std::string lowercaseName;
  std::vector<std::string> declaredPrefixes;
};

struct HtmlTag {
  std::string name;
  bool closing = false;
  bool selfClosing = false;
  std::vector<std::pair<std::string, std::string>> attributes;
};

// Tokenizes one tag the way an HTML parser does. Returns false when the "<"
// does not start a complete tag, so the caller keeps it as text.
bool parseHtmlTag(const std::string& html, std::size_t position, HtmlTag& tag,
                  std::size_t& next) {
  std::size_t index = position + 1;
  if (index < html.size() && html[index] == '/') {
    tag.closing = true;
    ++index;
  }
  if (index >= html.size() || !isAsciiLetter(html[index])) {
    return false;
  }
  const std::size_t nameStart = index;
  while (index < html.size() && !isHtmlSpace(html[index]) &&
         html[index] != '/' && html[index] != '>') {
    ++index;
  }
  tag.name = html.substr(nameStart, index - nameStart);

  while (index < html.size()) {
    const char character = html[index];
    if (isHtmlSpace(character)) {
      ++index;
    } else if (character == '>') {
      next = index + 1;
      return true;
    } else if (character == '/') {
      if (index + 1 < html.size() && html[index + 1] == '>') {
        tag.selfClosing = true;
        next = index + 2;
        return true;
      }
      ++index;
    } else {
      const std::size_t attributeStart = index++;
      while (index < html.size() && !isHtmlSpace(html[index]) &&
             html[index] != '/' && html[index] != '>' && html[index] != '=') {
        ++index;
      }
      std::string name = html.substr(attributeStart, index - attributeStart);
      while (index < html.size() && isHtmlSpace(html[index])) {
        ++index;
      }
      std::string value;
      if (index < html.size() && html[index] == '=') {
        ++index;
        while (index < html.size() && isHtmlSpace(html[index])) {
          ++index;
        }
        if (index < html.size() &&
            (html[index] == '"' || html[index] == '\'')) {
          const std::size_t valueEnd = html.find(html[index], index + 1);
          if (valueEnd == std::string::npos) {
            return false;
          }
          value = html.substr(index + 1, valueEnd - index - 1);
          index = valueEnd + 1;
        } else {
          const std::size_t valueStart = index;
          while (index < html.size() && !isHtmlSpace(html[index]) &&
                 html[index] != '>') {
            ++index;
          }
          value = html.substr(valueStart, index - valueStart);
        }
      }
      tag.attributes.emplace_back(std::move(name), std::move(value));
    }
  }
  return false;
}

// Chapters are HTML serialized by the downloader, or XHTML from an imported
// EPUB. Rewrite either into well-formed XML so it can be parsed and embedded
// in the exported XHTML document.
std::string htmlToXml(const std::string& html) {
  static const std::unordered_set<std::string> voidElements = {
      "area", "base", "br",   "col",   "embed",  "hr",    "img",
      "input", "link", "meta", "param", "source", "track", "wbr"};
  static const std::unordered_set<std::string> rawTextElements = {
      "style", "textarea", "title"};
  // The exported chapter template binds the epub prefix.
  std::unordered_set<std::string> prefixes = {"xml", "xmlns", "epub"};
  std::vector<OpenElement> openElements;
  std::string output;
  output.reserve(html.size() + html.size() / 8);

  std::size_t index = 0;
  std::size_t textStart = 0;
  const auto flushText = [&](std::size_t end) {
    appendEscaped(output,
                  std::string_view(html).substr(textStart, end - textStart),
                  false);
  };
  const auto closeElement = [&]() {
    OpenElement& element = openElements.back();
    output += "</" + element.name + ">";
    for (const std::string& prefix : element.declaredPrefixes) {
      prefixes.erase(prefix);
    }
    openElements.pop_back();
  };
  const auto skipTo = [&](std::size_t end, std::size_t terminatorLength) {
    index = end == std::string::npos ? html.size() : end + terminatorLength;
    textStart = index;
  };

  while (index < html.size()) {
    if (html[index] != '<') {
      ++index;
      continue;
    }
    if (startsWithAt(html, index, "<!--")) {
      flushText(index);
      skipTo(html.find("-->", index + 4), 3);
      continue;
    }
    if (startsWithAt(html, index, "<![CDATA[")) {
      const std::size_t end = html.find("]]>", index);
      if (end != std::string::npos) {
        flushText(index);
        output.append(html, index, end + 3 - index);
        skipTo(end, 3);
        continue;
      }
    }
    if (startsWithAt(html, index, "<!") || startsWithAt(html, index, "<?")) {
      flushText(index);
      skipTo(html.find('>', index), 1);
      continue;
    }

    HtmlTag tag;
    std::size_t next = 0;
    if (!parseHtmlTag(html, index, tag, next)) {
      ++index;
      continue;
    }
    flushText(index);
    index = next;
    textStart = index;
    const std::string lowercaseName = lowercase(tag.name);

    if (tag.closing) {
      const std::string closingName =
          lowercase(toXmlElementName(tag.name, prefixes));
      const auto match =
          std::find_if(openElements.rbegin(), openElements.rend(),
                       [&](const OpenElement& element) {
                         return element.lowercaseName == closingName;
                       });
      if (match == openElements.rend()) {
        continue;
      }
      const std::size_t remaining =
          static_cast<std::size_t>(openElements.rend() - match) - 1;
      while (openElements.size() > remaining) {
        closeElement();
      }
      continue;
    }

    if (lowercaseName == "script") {
      const std::size_t end = findIgnoringCase(html, "</script", index);
      skipTo(end == std::string::npos ? end : html.find('>', end), 1);
      continue;
    }

    // Prefixes declared on this tag apply to its own name and attributes,
    // and stay bound until the element closes.
    std::vector<std::string> declaredPrefixes;
    for (const auto& attribute : tag.attributes) {
      const std::string& attributeName = attribute.first;
      if (attributeName.rfind("xmlns:", 0) == 0 &&
          isNcName(std::string_view(attributeName).substr(6)) &&
          prefixes.insert(attributeName.substr(6)).second) {
        declaredPrefixes.push_back(attributeName.substr(6));
      }
    }
    const std::string name = toXmlElementName(tag.name, prefixes);
    output += "<" + name;
    std::unordered_set<std::string> seenAttributes;
    for (const auto& [attributeName, value] : tag.attributes) {
      if (!isXmlName(attributeName, prefixes) ||
          !seenAttributes.insert(attributeName).second) {
        continue;
      }
      output += " " + attributeName + "=\"";
      appendEscaped(output, value, true);
      output += "\"";
    }
    if (tag.selfClosing || voidElements.contains(lowercaseName)) {
      output += "/>";
      for (const std::string& prefix : declaredPrefixes) {
        prefixes.erase(prefix);
      }
      continue;
    }
    output += ">";
    openElements.push_back(
        OpenElement{name, lowercase(name), std::move(declaredPrefixes)});

    if (rawTextElements.contains(lowercaseName)) {
      const std::size_t end =
          findIgnoringCase(html, "</" + lowercaseName, index);
      const std::size_t contentEnd =
          end == std::string::npos ? html.size() : end;
      appendRawText(output,
                    std::string_view(html).substr(index, contentEnd - index));
      index = contentEnd;
      textStart = index;
    }
  }
  flushText(html.size());
  while (!openElements.empty()) {
    closeElement();
  }
  return output;
}

void removeUnsafeContent(pugi::xml_node node) {
  for (pugi::xml_node child = node.first_child(); child;) {
    pugi::xml_node next = child.next_sibling();
    const std::string name = lowercase(child.name());
    if (name == "script" || name == "iframe" || name == "object" ||
        name == "embed") {
      node.remove_child(child);
    } else {
      for (pugi::xml_attribute attribute = child.first_attribute();
           attribute;) {
        pugi::xml_attribute nextAttribute = attribute.next_attribute();
        const std::string attributeName = lowercase(attribute.name());
        if (attributeName.rfind("on", 0) == 0) {
          child.remove_attribute(attribute);
        }
        attribute = nextAttribute;
      }
      removeUnsafeContent(child);
    }
    child = next;
  }
}

std::string serializeChildren(const pugi::xml_node& root) {
  std::ostringstream output;
  for (const pugi::xml_node& child : root.children()) {
    child.print(output, "", pugi::format_raw, pugi::encoding_utf8);
  }
  return output.str();
}

void processImages(
    pugi::xml_node node,
    ZipWriter& zip,
    std::unordered_map<std::string, EpubAsset>& knownAssets,
    std::vector<EpubAsset>& assets) {
  for (pugi::xml_node child = node.first_child(); child;) {
    pugi::xml_node next = child.next_sibling();
    if (lowercase(child.name()) != "img") {
      processImages(child, zip, knownAssets, assets);
      child = next;
      continue;
    }

    pugi::xml_attribute source = child.attribute("src");
    const std::filesystem::path localPath =
        source ? localPathFromUri(source.value()) : std::filesystem::path();
    if (localPath.empty() || !std::filesystem::is_regular_file(localPath)) {
      node.remove_child(child);
      child = next;
      continue;
    }

    const std::string key =
        std::filesystem::weakly_canonical(localPath).string();
    auto assetIterator = knownAssets.find(key);
    if (assetIterator == knownAssets.end()) {
      const std::string extension = normalizedImageExtension(localPath);
      const std::string index = std::to_string(assets.size());
      EpubAsset asset{
          "image-" + index,
          "EPUB/images/image-" + index + extension,
          imageMediaType(extension),
      };
      zip.addFile(asset.archivePath, localPath);
      assets.push_back(asset);
      assetIterator = knownAssets.emplace(key, std::move(asset)).first;
    }
    const std::string relativePath =
        "../images/" +
        std::filesystem::path(assetIterator->second.archivePath)
            .filename()
            .string();
    source.set_value(relativePath.c_str());
    child.remove_attribute("srcset");
    child = next;
  }
}

} // namespace

std::filesystem::path localPathFromUri(const std::string& uri) {
  constexpr const char* FILE_SCHEME = "file://";
  if (uri.rfind(FILE_SCHEME, 0) == 0) {
    return percentDecode(uri.substr(7));
  }
  if (!uri.empty() && uri.front() == '/') {
    return percentDecode(uri);
  }
  return {};
}

std::string normalizedImageExtension(const std::filesystem::path& path) {
  const std::string extension = lowercase(path.extension().string());
  static const std::unordered_set<std::string> supported = {
      ".avif", ".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"};
  return supported.contains(extension) ? extension : ".png";
}

std::string imageMediaType(const std::string& extension) {
  if (extension == ".avif") {
    return "image/avif";
  }
  if (extension == ".gif") {
    return "image/gif";
  }
  if (extension == ".jpeg" || extension == ".jpg") {
    return "image/jpeg";
  }
  if (extension == ".svg") {
    return "image/svg+xml";
  }
  if (extension == ".webp") {
    return "image/webp";
  }
  return "image/png";
}

std::string prepareChapterBody(
    const EpubArchiveChapter& chapter,
    ZipWriter& zip,
    std::unordered_map<std::string, EpubAsset>& knownAssets,
    std::vector<EpubAsset>& assets) {
  const std::string body =
      htmlToXml(extractBody(readTextFile(chapter.htmlPath)));
  pugi::xml_document document;
  const std::string wrapped = "<root>" + body + "</root>";
  const pugi::xml_parse_result parsed =
      document.load_string(wrapped.c_str(), pugi::parse_default);
  if (!parsed) {
    throw std::runtime_error(
        "Downloaded chapter is not valid XHTML near byte " +
        std::to_string(parsed.offset) + ": " + parsed.description());
  }

  pugi::xml_node root = document.child("root");
  removeUnsafeContent(root);
  processImages(root, zip, knownAssets, assets);
  return serializeChildren(root);
}

} // namespace margelo::nitro::nitroepub
