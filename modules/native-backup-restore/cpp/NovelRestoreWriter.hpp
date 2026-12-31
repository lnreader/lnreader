#pragma once

#include "JsonReader.hpp"

#include <sqlite3.h>

#include <memory>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace lnreader::restore {

/**
 * What to write, described by the app from its Drizzle schema (see
 * getNativeRestorePlan). Nothing here knows a column by name.
 */
struct RestorePlan {
  struct Column {
    enum class Encoding : uint8_t {
      /** Stored as it is. */
      Plain,
      /** 1 or 0, by JavaScript truthiness. */
      Boolean,
    };
    std::string key;
    std::string name;
    Encoding encoding = Encoding::Plain;
    /** Stored when the backup has no such key. */
    JsonValue defaultValue;
    /** Stored whatever the backup says, unless missing. */
    JsonValue fixedValue;
  };

  std::vector<Column> novelColumns;
  std::vector<Column> chapterColumns;
  std::string appStorageUri;
  std::string novelStorageUri;
  std::string resetStatsSql;
  std::string statsSql;
  std::string statsWithDatesSql;
  std::string statsLastReadSql;

  explicit RestorePlan(std::string json);
  RestorePlan(const RestorePlan&) = delete;
  RestorePlan& operator=(const RestorePlan&) = delete;

  int novelColumn(std::string_view key) const { return find(novelColumns, key, 0); }
  int chapterColumn(std::string_view key) const { return find(chapterColumns, key, 0); }
  /** Looks at `hint` first: a backup lists its keys in the same order each time. */
  static int find(const std::vector<Column>& columns, std::string_view key, size_t hint);

private:
  std::string source;
};

/** One novel file of a backup, parsed. */
struct BackupNovel {
  /** False when the file is not JSON or not a novel. */
  bool isNovel = false;
  /** False when the file names its plugin but cannot be restored. */
  bool isRestorable = false;
  bool hasStoredCover = false;
  bool hasReadTime = false;
  std::string_view pluginId;
  std::string_view path;
  JsonValue id;
  std::vector<JsonValue> values;
  size_t chapterCount = 0;
  /** `chapterCount` rows of one value per chapter column. */
  std::vector<JsonValue> chapters;
  std::vector<double> backupChapterIds;
  /** Set by NovelRestoreWriter::write, in the order of `backupChapterIds`. */
  std::vector<double> restoredChapterIds;

  static std::unique_ptr<BackupNovel> parse(
      std::string text, const RestorePlan& plan, bool withChapterIds);

  BackupNovel(const BackupNovel&) = delete;
  BackupNovel& operator=(const BackupNovel&) = delete;

private:
  BackupNovel() = default;
  std::string text;
  std::string cover;
};

struct SqliteError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/**
 * Writes novels over its own connection to the app's database. It must use
 * the SQLite library the app's other connection uses: two copies of SQLite in
 * one process break each other's file locks.
 */
class NovelRestoreWriter {
public:
  NovelRestoreWriter(const std::string& databasePath, const RestorePlan& plan);
  ~NovelRestoreWriter();
  NovelRestoreWriter(const NovelRestoreWriter&) = delete;
  NovelRestoreWriter& operator=(const NovelRestoreWriter&) = delete;

  void begin();
  /**
   * Restores one novel inside a savepoint. Returns its id, or -1 when it could
   * not be written and was rolled back alone. Throws when the transaction
   * itself is lost.
   */
  int64_t write(BackupNovel& novel);
  void commit();
  void rollback();

private:
  struct StatementDeleter {
    void operator()(sqlite3_stmt* statement) const { sqlite3_finalize(statement); }
  };
  struct ConnectionDeleter {
    void operator()(sqlite3* connection) const { sqlite3_close_v2(connection); }
  };
  using Statement = std::unique_ptr<sqlite3_stmt, StatementDeleter>;

  const RestorePlan& plan;
  std::unique_ptr<sqlite3, ConnectionDeleter> connection;
  Statement savepoint;
  Statement release;
  Statement selectNovelId;
  Statement updateCover;
  Statement deleteChapters;
  Statement resetStats;
  Statement insertChapter;
  /** By whether the novel's chapters have an updated time and a read time. */
  Statement updateStats[2][2];
  /** By the novel columns the backup has, which are the ones overwritten. */
  std::unordered_map<std::string, Statement> upsertNovel;
  int chapterNovelIdColumn;
  int chapterIsDownloadedColumn;
  int chapterUnreadColumn;
  int chapterReadTimeColumn;
  int chapterUpdatedTimeColumn;

  [[noreturn]] void fail() const;
  Statement prepare(const std::string& sql) const;
  void execute(const char* sql) const;
  /** Runs a statement that returns no rows, and resets it. */
  void run(sqlite3_stmt* statement) const;
  void bind(sqlite3_stmt* statement, int index, const JsonValue& value) const;
  /** Encodes and binds a column; returns whether it is stored as non-NULL and as 1. */
  struct Stored {
    bool isNull;
    bool isOne;
  };
  Stored bindColumn(
      sqlite3_stmt* statement, int index, const RestorePlan::Column& column, const JsonValue& value) const;
  sqlite3_stmt* upsertStatement(const BackupNovel& novel);
  int64_t restore(BackupNovel& novel);
};

} // namespace lnreader::restore
