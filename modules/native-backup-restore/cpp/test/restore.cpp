// usage: restore <database> <plan.json> <novel.json>...
// Restores the files in one transaction, as the app does, and prints one line
// for each: the restored novel's id, "failed", or "not a novel".
#include "../NovelRestoreWriter.hpp"

#include <fstream>
#include <iostream>
#include <iterator>

using namespace lnreader::restore;

static std::string readFile(const char* path) {
  std::ifstream file(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(file), {}};
}

int main(int argc, char** argv) {
  RestorePlan plan(readFile(argv[2]));
  NovelRestoreWriter writer(argv[1], plan);
  writer.begin();
  for (int i = 3; i < argc; i++) {
    auto novel = BackupNovel::parse(readFile(argv[i]), plan, true);
    if (!novel || !novel->isNovel) {
      std::cout << "not a novel\n";
      continue;
    }
    int64_t id = novel->isRestorable ? writer.write(*novel) : -1;
    if (id < 0) {
      std::cout << "failed\n";
    } else {
      std::cout << id << "\n";
    }
  }
  writer.commit();
}
