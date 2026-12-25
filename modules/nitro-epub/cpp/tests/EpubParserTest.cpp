#include "../import/EpubParser.hpp"

#include <algorithm>
// Keep the checks below active in -DNDEBUG builds.
#undef NDEBUG
#include <cassert>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

namespace {

void writeFile(const std::filesystem::path& path, const std::string& content) {
  std::filesystem::create_directories(path.parent_path());
  std::ofstream file(path);
  file << content;
}

std::string readFile(const std::filesystem::path& path) {
  std::ifstream file(path);
  return {std::istreambuf_iterator<char>(file),
          std::istreambuf_iterator<char>()};
}

bool containsPath(const std::vector<std::string>& paths,
                  const std::filesystem::path& expectedPath) {
  return std::find(paths.begin(), paths.end(), expectedPath.string()) !=
         paths.end();
}

EpubMetadata parseNavFixture(const std::filesystem::path& directory,
                             const std::string& navs) {
  writeFile(
      directory / "META-INF/container.xml",
      R"xml(<?xml version="1.0"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles>
</container>)xml");
  writeFile(
      directory / "OEBPS/content.opf",
      R"xml(<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Nav fixture</dc:title>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="one" href="Text/one.xhtml" media-type="application/xhtml+xml"/>
    <item id="two" href="Text/two.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="one"/>
    <itemref idref="two"/>
  </spine>
</package>)xml");
  writeFile(directory / "OEBPS/nav.xhtml",
            "<html xmlns=\"http://www.w3.org/1999/xhtml\" "
            "xmlns:epub=\"http://www.idpf.org/2007/ops\"><body>" +
                navs + "</body></html>");
  writeFile(directory / "OEBPS/Text/one.xhtml",
            "<html><body><p>One</p></body></html>");
  writeFile(directory / "OEBPS/Text/two.xhtml",
            "<html><body><p>Two</p></body></html>");
  return parseEpub(directory.string());
}

} // namespace

int main(int argc, char** argv) {
  assert(argc == 2);
  const std::filesystem::path fixtureDirectory = argv[1];
  std::filesystem::remove_all(fixtureDirectory);

  writeFile(
      fixtureDirectory / "META-INF/container.xml",
      R"xml(<?xml version="1.0"?>
<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container">
  <ocf:rootfiles>
    <ocf:rootfile full-path="OEBPS/content.opf"/>
  </ocf:rootfiles>
</ocf:container>)xml");

  writeFile(
      fixtureDirectory / "OEBPS/content.opf",
      R"xml(<?xml version="1.0"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf"
             xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0">
  <opf:metadata>
    <dc:title>Image fixture</dc:title>
    <opf:meta name="cover" content="cover-document"/>
  </opf:metadata>
  <opf:manifest>
    <opf:item id="nav" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <opf:item id="cover-document" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="chapter" href="Text/chapter.xhtml" media-type="application/xhtml+xml"/>
    <opf:item id="jpeg" href="Images/cover.jpg" media-type="image/jpeg"/>
    <opf:item id="png" href="Images/illustration.png" media-type="image/png"/>
    <opf:item id="webp" href="Images/illustration.webp" media-type="image/webp"/>
    <opf:item id="gif" href="Images/illustration.gif" media-type="image/gif"/>
    <opf:item id="svg" href="Images/illustration.svg" media-type="image/svg+xml"/>
  </opf:manifest>
  <opf:spine>
    <opf:itemref idref="cover-document"/>
    <opf:itemref idref="chapter"/>
  </opf:spine>
</opf:package>)xml");

  writeFile(
      fixtureDirectory / "OEBPS/toc.ncx",
      R"xml(<?xml version="1.0"?>
<ncx:ncx xmlns:ncx="http://www.daisy.org/z3986/2005/ncx/">
  <ncx:navMap>
    <ncx:navPoint>
      <ncx:navLabel><ncx:text>Chapter</ncx:text></ncx:navLabel>
      <ncx:content src="Text/chapter.xhtml"/>
      <ncx:navPoint>
        <ncx:navLabel><ncx:text>Chapter section</ncx:text></ncx:navLabel>
        <ncx:content src="Text/chapter.xhtml#section"/>
      </ncx:navPoint>
    </ncx:navPoint>
  </ncx:navMap>
</ncx:ncx>)xml");
  writeFile(
      fixtureDirectory / "OEBPS/Text/chapter.xhtml",
      R"xml(<html><body>
<svg><title>Chapter art</title><image width="1200" height="1600" href="../Images/illustration.png"/></svg>
<svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/illustration.webp"/><path d="M0 0h10v10z"/></svg>
</body></html>)xml");
  writeFile(
      fixtureDirectory / "OEBPS/Text/cover.xhtml",
      R"xml(<html><body><svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/cover.jpg"/></svg></body></html>)xml");

  const EpubMetadata metadata = parseEpub(fixtureDirectory.string());
  const std::filesystem::path imageDirectory = fixtureDirectory / "OEBPS/Images";

  assert(metadata.name == "Image fixture");
  assert(metadata.imagePaths.size() == 5);
  assert(containsPath(metadata.imagePaths, imageDirectory / "cover.jpg"));
  assert(containsPath(metadata.imagePaths,
                      imageDirectory / "illustration.png"));
  assert(containsPath(metadata.imagePaths,
                      imageDirectory / "illustration.webp"));
  assert(containsPath(metadata.imagePaths,
                      imageDirectory / "illustration.gif"));
  assert(containsPath(metadata.imagePaths,
                      imageDirectory / "illustration.svg"));
  assert(metadata.cover == (imageDirectory / "cover.jpg").string());
  assert(metadata.chapters.size() == 2);
  assert(metadata.chapters.front().path ==
         (fixtureDirectory / "OEBPS/Text/cover.xhtml").string());
  assert(metadata.chapters[1].name == "Chapter");

  const std::string coverChapter =
      readFile(fixtureDirectory / "OEBPS/Text/cover.xhtml");
  assert(coverChapter.find("<svg") == std::string::npos);
  assert(coverChapter.find("<img src=\"../Images/cover.jpg\"") !=
         std::string::npos);

  const std::string regularChapter =
      readFile(fixtureDirectory / "OEBPS/Text/chapter.xhtml");
  assert(regularChapter.find(
             "<img width=\"1200\" height=\"1600\" "
             "src=\"../Images/illustration.png\" alt=\"Chapter art\"") !=
         std::string::npos);
  assert(regularChapter.find(
             "<image xlink:href=\"../Images/illustration.webp\"") !=
         std::string::npos);
  assert(regularChapter.find("<path d=\"M0 0h10v10z\"") !=
         std::string::npos);

  // The toc nav names the chapters even when landmarks or page-list come
  // first, and nested entries into the same file keep the chapter's title.
  const std::string tocNav = R"xml(<nav epub:type="toc"><ol>
  <li><a href="Text/one.xhtml">Chapter One</a>
    <ol><li><a href="Text/one.xhtml#part">Part of One</a></li></ol></li>
  <li><a href="Text/two.xhtml">Chapter Two</a></li>
</ol></nav>)xml";
  const std::string landmarksNav = R"xml(<nav epub:type="landmarks"><ol>
  <li><a epub:type="bodymatter" href="Text/one.xhtml">Start of Content</a></li>
</ol></nav>)xml";
  const std::string pageListNav = R"xml(<nav epub:type="page-list"><ol>
  <li><a href="Text/one.xhtml#page1">1</a></li>
  <li><a href="Text/two.xhtml#page2">2</a></li>
</ol></nav>)xml";
  std::vector<std::string> navOrder = {landmarksNav, pageListNav, tocNav};
  std::sort(navOrder.begin(), navOrder.end());
  int orderIndex = 0;
  do {
    const EpubMetadata navMetadata = parseNavFixture(
        fixtureDirectory / ("nav" + std::to_string(orderIndex++)),
        navOrder[0] + navOrder[1] + navOrder[2]);
    assert(navMetadata.chapters.size() == 2);
    assert(navMetadata.chapters[0].name == "Chapter One");
    assert(navMetadata.chapters[1].name == "Chapter Two");
  } while (std::next_permutation(navOrder.begin(), navOrder.end()));
  assert(orderIndex == 6);

  // Any prefix bound to the OPS namespace, among other type tokens.
  const EpubMetadata prefixedMetadata = parseNavFixture(
      fixtureDirectory / "nav-prefixed",
      landmarksNav +
          R"xml(<nav xmlns:ops="http://www.idpf.org/2007/ops" ops:type="foo toc"><ol>
  <li><a href="Text/one.xhtml">Chapter One</a></li>
  <li><a href="Text/two.xhtml">Chapter Two</a></li>
</ol></nav>)xml");
  assert(prefixedMetadata.chapters.size() == 2);
  assert(prefixedMetadata.chapters[0].name == "Chapter One");
  assert(prefixedMetadata.chapters[1].name == "Chapter Two");

  // Without a toc nav, every nav is still read.
  const EpubMetadata untypedMetadata = parseNavFixture(
      fixtureDirectory / "nav-untyped", R"xml(<nav><ol>
  <li><a href="Text/one.xhtml">Chapter One</a></li>
</ol></nav>
<nav><ol>
  <li><a href="Text/two.xhtml">Chapter Two</a></li>
</ol></nav>)xml");
  assert(untypedMetadata.chapters.size() == 2);
  assert(untypedMetadata.chapters[0].name == "Chapter One");
  assert(untypedMetadata.chapters[1].name == "Chapter Two");

  return 0;
}
