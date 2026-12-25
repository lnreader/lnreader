#include "../export/EpubContentProcessor.hpp"
#include "../export/EpubExporter.hpp"
#include "../export/TranslationBadge.hpp"

#include <cassert>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <unordered_map>
#include <vector>

using namespace margelo::nitro::nitroepub;

namespace {

std::uint16_t read16(const std::vector<std::uint8_t>& bytes,
                     std::size_t offset) {
  return static_cast<std::uint16_t>(bytes[offset]) |
         static_cast<std::uint16_t>(bytes[offset + 1] << 8);
}

} // namespace

int main(int argc, char** argv) {
  assert(argc == 2);
  const std::filesystem::path fixtureDirectory = argv[1];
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

  const std::filesystem::path chapterPath =
      fixtureDirectory / "chapter.html";
  {
    std::ofstream chapter(chapterPath);
    chapter << "<html><body><h1>One &amp; Two</h1>"
            << "<img src=\"file://" << imagePath.string() << "\">"
            << "<img src=\"file:///missing.png\">"
            << "<script>alert('removed')</script></body></html>";
  }

  const std::filesystem::path outputPath = fixtureDirectory / "fixture.epub";
  const EpubArchiveResult result = exportEpubArchive(
      EpubArchiveMetadata{
          "Fixture & Book",
          "en",
          "",
          "Description",
          "LNReader",
          "urn:lnreader:test",
          "body { line-height: 1.5; }",
          "",
      },
      {
          EpubArchiveChapter{
              "Chapter <One>",
              chapterPath.string(),
              "1",
              "2",
          },
          EpubArchiveChapter{
              "Missing chapter",
              (fixtureDirectory / "missing.html").string(),
              "1",
              "3",
          },
      },
      outputPath.string());

  assert(result.chapterCount == 1);
  assert(std::filesystem::is_regular_file(outputPath));

  std::ifstream epub(outputPath, std::ios::binary);
  const std::vector<std::uint8_t> bytes(
      (std::istreambuf_iterator<char>(epub)),
      std::istreambuf_iterator<char>());
  assert(bytes.size() > 30);
  assert(bytes[0] == 0x50 && bytes[1] == 0x4b && bytes[2] == 0x03 &&
         bytes[3] == 0x04);
  assert(read16(bytes, 8) == 0);
  const std::uint16_t nameLength = read16(bytes, 26);
  const std::string firstName(bytes.begin() + 30,
                              bytes.begin() + 30 + nameLength);
  assert(firstName == "mimetype");

  const std::filesystem::path translatedPath =
      fixtureDirectory / "translated.html";
  const std::string badge =
      std::string("<img class=\"translation-attribution\" alt=\"Badge\" ") +
      "src=\"" + TRANSLATION_BADGE + "\"";
  {
    std::ofstream translated(translatedPath);
    translated << "<!DOCTYPE html><html><head></head><body>" << badge
               << " srcset=\"https://example.com/remote.png 1x\">"
               << "<p>Text</p>"
               << "<img src=\"data:image/png;base64,AAAA\">"
               << "<img class=\"translation-attribution\" "
               << "src=\"https://example.com/remote.png\">"
               << "<img class=\"translation-attribution\" "
               << "src=\"data:image/svg+xml;base64,AAAA\" "
               << "srcset=\"https://example.com/remote.png 1x\">"
               << "<img class=\"translation-attribution\" "
               << "src=\"data:image/png;base64,AAAA\">"
               << "<img src=\"file://" << imagePath.string() << "\">"
               << "</body></html>";
  }
  ZipWriter zip(fixtureDirectory / "translated.epub");
  std::unordered_map<std::string, EpubAsset> knownAssets;
  std::vector<EpubAsset> assets;
  const std::string body = prepareChapterBody(
      EpubArchiveChapter{"Translated", translatedPath.string(), "1", "4"}, zip,
      knownAssets, assets);
  assert(body == badge + "/><p>Text</p><img src=\"../images/image-0.png\"/>");
  assert(assets.size() == 1);

  return 0;
}
