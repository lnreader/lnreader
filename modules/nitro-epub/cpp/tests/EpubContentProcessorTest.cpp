#include "../export/EpubContentProcessor.hpp"

#include <cassert>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <unordered_map>
#include <vector>

using namespace margelo::nitro::nitroepub;

namespace {

std::filesystem::path fixtureDirectory;
int chapterCounter = 0;

std::string prepare(const std::string& html) {
  const std::filesystem::path chapterPath =
      fixtureDirectory / ("chapter-" + std::to_string(++chapterCounter) +
                          ".html");
  {
    std::ofstream chapter(chapterPath);
    chapter << html;
  }
  ZipWriter zip(fixtureDirectory /
                ("chapter-" + std::to_string(chapterCounter) + ".zip"));
  std::unordered_map<std::string, EpubAsset> knownAssets;
  std::vector<EpubAsset> assets;
  return prepareChapterBody(
      EpubArchiveChapter{"Chapter", chapterPath.string(), "1", "1"}, zip,
      knownAssets, assets);
}

bool contains(const std::string& value, const std::string& part) {
  return value.find(part) != std::string::npos;
}

} // namespace

int main(int argc, char** argv) {
  assert(argc == 2);
  fixtureDirectory = argv[1];
  std::filesystem::remove_all(fixtureDirectory);
  std::filesystem::create_directories(fixtureDirectory);

  const std::filesystem::path imagePath = fixtureDirectory / "image.png";
  {
    const std::uint8_t png[] = {
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    };
    std::ofstream image(imagePath, std::ios::binary);
    image.write(reinterpret_cast<const char*>(png), sizeof(png));
  }

  // Text in angle brackets that the downloader serialized as a tag whose
  // attribute names are not valid XML.
  const std::string bracketText = prepare(
      "<html><head></head><body><p><dari guru=\"\" sekelas.=\"\" "
      "melihat<=\"\" p=\"\"></dari></p><p>jadi…&gt;</p>"
      "<p><skill: fire=\"\">x</skill:></p></body></html>");
  assert(contains(bracketText, "<dari guru=\"\" sekelas.=\"\" p=\"\"/>"));
  assert(!contains(bracketText, "melihat"));
  assert(contains(bracketText, "<p>jadi…&gt;</p>"));
  assert(contains(bracketText, "<skill- fire=\"\">x</skill->"));

  // Well-formed XHTML from an imported EPUB.
  const std::string importedXhtml = prepare(
      "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n"
      "<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>One</title>"
      "</head><body><section epub:type=\"chapter\"><!-- a > b -->"
      "<p>One<br></br>Two&#160;&nbsp;</p><img alt=\"1 > 0\" src=\"file://" +
      imagePath.string() +
      "\"></img><table><colgroup><col span=\"1\"></col></colgroup></table>"
      "<svg xmlns:xlink=\"http://www.w3.org/1999/xlink\"><image "
      "xlink:href=\"a.png\"/></svg></section></body></html>");
  assert(contains(importedXhtml, "<section epub:type=\"chapter\">"));
  assert(contains(importedXhtml, "<p>One<br/>Two  </p>"));
  assert(contains(importedXhtml,
                  "<img alt=\"1 > 0\" src=\"../images/image-0.png\"/>"));
  assert(contains(importedXhtml, "<col span=\"1\"/></colgroup>"));
  assert(contains(importedXhtml, "<image xlink:href=\"a.png\"/>"));
  assert(!contains(importedXhtml, "<!--"));

  // Stray markup characters, scripts and unclosed elements.
  const std::string looseHtml = prepare(
      "<body><p>a < b && c &copy; d</p><script>if (a<b && c) {}</script>"
      "<div><p>unclosed <b>bold</div></p><p title='say \"hi\"'>tail");
  assert(contains(looseHtml, "<p>a &lt; b &amp;&amp; c &amp;copy; d</p>"));
  assert(!contains(looseHtml, "script"));
  assert(contains(looseHtml, "<div><p>unclosed <b>bold</b></p></div>"));
  assert(contains(looseHtml, "<p title=\"say &quot;hi&quot;\">tail</p>"));

  // Custom but well-formed tags (e.g. game-style system messages) are kept.
  const std::string customTags = prepare(
      "<body><p>Hi <system>Ding!</system> <Skill name=\"x\">Fireball</Skill>"
      "</p><status><p>HP 10</p></status></body>");
  assert(contains(customTags, "<system>Ding!</system>"));
  assert(contains(customTags, "<Skill name=\"x\">Fireball</Skill>"));
  assert(contains(customTags, "<status><p>HP 10</p></status>"));

  // Namespace prefixes are only kept while a declaration is in scope.
  const std::string namespaces = prepare(
      "<body><m:math xmlns:m=\"http://www.w3.org/1998/Math/MathML\">"
      "<m:mi>x</m:mi></m:math><m:mi>y</m:mi>"
      "<a xlink:href=\"#x\" foo:bar=\"1\" href=\"#y\">z</a></body>");
  assert(contains(namespaces, "<m:math xmlns:m=\"http://www.w3.org/1998/"
                              "Math/MathML\"><m:mi>x</m:mi></m:math>"));
  assert(contains(namespaces, "<m-mi>y</m-mi>"));
  assert(contains(namespaces, "<a href=\"#y\">z</a>"));

  return 0;
}
