#include "NovelRestoreWriter.hpp"

#include <cmath>

namespace lnreader::restore {

namespace {

bool startsWith(std::string_view text, std::string_view prefix) {
  return text.substr(0, prefix.size()) == prefix;
}

bool isTruthy(const JsonValue& value) {
  switch (value.kind) {
    case JsonValue::Kind::True:
    case JsonValue::Kind::Container: return true;
    case JsonValue::Kind::Number: return value.number != 0;
    case JsonValue::Kind::String: return value.length > 0;
    default: return false;
  }
}

std::vector<RestorePlan::Column> readColumns(JsonReader& json) {
  std::vector<RestorePlan::Column> columns;
  json.readArray([&] {
    RestorePlan::Column column;
    json.readObject([&](std::string_view key) {
      const JsonValue value = json.readValue();
      if (key == "key") {
        column.key = value.string();
      } else if (key == "name") {
        column.name = value.string();
      } else if (key == "encoding") {
        if (value.string() == "boolean") {
          column.encoding = RestorePlan::Column::Encoding::Boolean;
        } else if (value.string() != "plain") {
          throw JsonError("Unknown column encoding");
        }
      } else if (key == "default") {
        column.defaultValue = value;
      } else if (key == "fixed") {
        column.fixedValue = value;
      }
    });
    columns.push_back(std::move(column));
  });
  return columns;
}

std::string columnList(const std::vector<RestorePlan::Column>& columns) {
  std::string names;
  std::string values;
  for (const auto& column : columns) {
    names += (names.empty() ? "\"" : ", \"") + column.name + "\"";
    values += values.empty() ? "?" : ", ?";
  }
  return "(" + names + ") VALUES (" + values + ")";
}

} // namespace

RestorePlan::RestorePlan(std::string json) : source(std::move(json)) {
  JsonReader reader(source.data(), source.data() + source.size());
  reader.readObject([&](std::string_view key) {
    if (key == "novelColumns") {
      novelColumns = readColumns(reader);
    } else if (key == "chapterColumns") {
      chapterColumns = readColumns(reader);
    } else {
      const std::string_view value = reader.readString();
      if (key == "appStorageUri") appStorageUri = value;
      if (key == "novelStorageUri") novelStorageUri = value;
      if (key == "resetStatsSql") resetStatsSql = value;
      if (key == "statsSql") statsSql = value;
      if (key == "statsWithDatesSql") statsWithDatesSql = value;
      if (key == "statsLastReadSql") statsLastReadSql = value;
    }
  });
}

int RestorePlan::find(const std::vector<Column>& columns, std::string_view key, size_t hint) {
  if (hint < columns.size() && columns[hint].key == key) return static_cast<int>(hint);
  for (size_t i = 0; i < columns.size(); i++) {
    if (columns[i].key == key) return static_cast<int>(i);
  }
  return -1;
}

std::unique_ptr<BackupNovel> BackupNovel::parse(
    std::string text, const RestorePlan& plan, bool withChapterIds) {
  std::unique_ptr<BackupNovel> novel(new BackupNovel());
  novel->text = std::move(text);
  novel->values.resize(plan.novelColumns.size());
  const size_t width = plan.chapterColumns.size();
  const int readTimeColumn = plan.chapterColumn("readTime");
  JsonValue pluginId;
  JsonValue path;
  JsonValue coverValue;
  bool hasChapterList = false;
  // A chapter that is not an object has no path, which the table requires.
  bool hasInvalidChapter = false;

  try {
    JsonReader json(novel->text.data(), novel->text.data() + novel->text.size());
    size_t novelHint = 0;
    json.readObject([&](std::string_view key) {
      if (key == "chapters") {
        // As in JSON.parse, the last of several equal keys counts.
        novel->chapters.clear();
        novel->backupChapterIds.clear();
        novel->chapterCount = 0;
        hasInvalidChapter = false;
        hasChapterList = json.peek() == '[';
        if (!hasChapterList) {
          json.readValue();
          return;
        }
        json.readArray([&] {
          const size_t row = novel->chapters.size();
          novel->chapters.resize(row + width);
          novel->chapterCount++;
          double id = std::nan("");
          if (json.peek() == '{') {
            size_t hint = 0;
            json.readObject([&](std::string_view chapterKey) {
              const JsonValue value = json.readValue();
              if (withChapterIds && chapterKey == "id") {
                id = value.kind == JsonValue::Kind::Number ? value.number : std::nan("");
                return;
              }
              const int column = RestorePlan::find(plan.chapterColumns, chapterKey, hint);
              if (column >= 0) {
                novel->chapters[row + column] = value;
                hint = column + 1;
              }
            });
          } else {
            json.readValue();
            hasInvalidChapter = true;
          }
          if (withChapterIds) novel->backupChapterIds.push_back(id);
        });
        return;
      }
      const JsonValue value = json.readValue();
      if (key == "id") novel->id = value;
      if (key == "pluginId") pluginId = value;
      if (key == "path") path = value;
      if (key == "cover") coverValue = value;
      const int column = RestorePlan::find(plan.novelColumns, key, novelHint);
      if (column >= 0) {
        novel->values[column] = value;
        novelHint = column + 1;
      }
    });
    json.expectEnd();
  } catch (const JsonError&) {
    return novel;
  }
  if (!pluginId.isString() || !path.isString() || !hasChapterList) return novel;

  novel->isNovel = true;
  novel->pluginId = pluginId.string();
  novel->path = path.string();
  if (hasInvalidChapter || !(coverValue.isNullish() || coverValue.isString())) return novel;
  novel->isRestorable = true;

  // A cover the backup carries itself is stored relative to the app's storage.
  if (coverValue.isString() && coverValue.length > 0 && !startsWith(coverValue.string(), "http")) {
    novel->hasStoredCover = true;
    novel->cover = plan.appStorageUri;
    novel->cover += coverValue.string();
    novel->values[plan.novelColumn("cover")] = JsonValue::ofString(novel->cover);
  }
  for (size_t i = 0; i < plan.novelColumns.size(); i++) {
    if (!plan.novelColumns[i].fixedValue.isMissing()) {
      novel->values[i] = plan.novelColumns[i].fixedValue;
    }
  }
  for (size_t i = 0; i < novel->chapterCount && !novel->hasReadTime; i++) {
    novel->hasReadTime = !novel->chapters[i * width + readTimeColumn].isNullish();
  }
  return novel;
}

NovelRestoreWriter::NovelRestoreWriter(const std::string& databasePath, const RestorePlan& plan)
    : plan(plan),
      chapterNovelIdColumn(plan.chapterColumn("novelId")),
      chapterIsDownloadedColumn(plan.chapterColumn("isDownloaded")),
      chapterUnreadColumn(plan.chapterColumn("unread")),
      chapterReadTimeColumn(plan.chapterColumn("readTime")),
      chapterUpdatedTimeColumn(plan.chapterColumn("updatedTime")) {
  sqlite3* opened = nullptr;
  const int status =
      sqlite3_open_v2(databasePath.c_str(), &opened, SQLITE_OPEN_READWRITE, nullptr);
  connection.reset(opened);
  if (status != SQLITE_OK) fail();
  sqlite3_busy_timeout(opened, 30000);
  // The same settings as the app's connection (setPragmas in db.ts), with a
  // smaller page cache because both connections are open at once.
  execute("PRAGMA synchronous = NORMAL");
  execute("PRAGMA temp_store = MEMORY");
  execute("PRAGMA cache_size = 2000");
  execute("PRAGMA foreign_keys = ON");
  // A batch fills more than the default 1000 pages, so every commit would also
  // copy the log into the database and wait for storage. Up to 16 MB of log
  // spreads that over a few batches.
  execute("PRAGMA wal_autocheckpoint = 4000");
  // The chapter triggers update the novel row once per chapter. This turns
  // them off for this connection only; the stats statements apply their result.
  if (sqlite3_db_config(opened, SQLITE_DBCONFIG_ENABLE_TRIGGER, 0, nullptr) != SQLITE_OK) fail();

  savepoint = prepare("SAVEPOINT restore_novel");
  release = prepare("RELEASE restore_novel");
  selectNovelId = prepare("SELECT id FROM Novel WHERE path = ? AND pluginId = ?");
  updateCover = prepare("UPDATE Novel SET cover = ? WHERE id = ?");
  deleteChapters = prepare("DELETE FROM Chapter WHERE novelId = ?");
  resetStats = prepare(plan.resetStatsSql);
  insertChapter = prepare("INSERT INTO Chapter " + columnList(plan.chapterColumns));
  for (int dates = 0; dates < 2; dates++) {
    for (int read = 0; read < 2; read++) {
      updateStats[dates][read] = prepare(
          (dates ? plan.statsWithDatesSql : plan.statsSql) +
          (read ? plan.statsLastReadSql : std::string()) + " WHERE id = ?");
    }
  }
}

// Statements are declared after the connection, so they are finalized first.
NovelRestoreWriter::~NovelRestoreWriter() = default;

void NovelRestoreWriter::fail() const {
  throw SqliteError(connection ? sqlite3_errmsg(connection.get()) : "Could not open the database");
}

NovelRestoreWriter::Statement NovelRestoreWriter::prepare(const std::string& sql) const {
  sqlite3_stmt* statement = nullptr;
  if (sqlite3_prepare_v3(
          connection.get(), sql.c_str(), -1, SQLITE_PREPARE_PERSISTENT, &statement, nullptr) !=
      SQLITE_OK) {
    fail();
  }
  return Statement(statement);
}

void NovelRestoreWriter::execute(const char* sql) const {
  if (sqlite3_exec(connection.get(), sql, nullptr, nullptr, nullptr) != SQLITE_OK) fail();
}

void NovelRestoreWriter::run(sqlite3_stmt* statement) const {
  sqlite3_step(statement);
  if (sqlite3_reset(statement) != SQLITE_OK) fail();
}

// Binds as op-sqlite does: a number that fits an int is an integer and any
// other number a double, which decides how a text column stores it.
void NovelRestoreWriter::bind(sqlite3_stmt* statement, int index, const JsonValue& value) const {
  int status = SQLITE_OK;
  switch (value.kind) {
    case JsonValue::Kind::Missing:
    case JsonValue::Kind::Null: status = sqlite3_bind_null(statement, index); break;
    case JsonValue::Kind::False: status = sqlite3_bind_int(statement, index, 0); break;
    case JsonValue::Kind::True: status = sqlite3_bind_int(statement, index, 1); break;
    case JsonValue::Kind::Number:
      if (value.number >= INT32_MIN && value.number <= INT32_MAX &&
          value.number == static_cast<int>(value.number)) {
        status = sqlite3_bind_int(statement, index, static_cast<int>(value.number));
      } else {
        status = sqlite3_bind_double(statement, index, value.number);
      }
      break;
    case JsonValue::Kind::String:
      status = sqlite3_bind_text(
          statement, index, value.text, static_cast<int>(value.length), SQLITE_STATIC);
      break;
    case JsonValue::Kind::Container: throw SqliteError("Cannot store an object or array");
  }
  if (status != SQLITE_OK) fail();
}

NovelRestoreWriter::Stored NovelRestoreWriter::bindColumn(
    sqlite3_stmt* statement, int index, const RestorePlan::Column& column,
    const JsonValue& value) const {
  const JsonValue& stored = value.isMissing() ? column.defaultValue : value;
  if (stored.isNullish()) {
    bind(statement, index, stored);
    return {true, false};
  }
  if (column.encoding == RestorePlan::Column::Encoding::Boolean) {
    const bool isOne = isTruthy(stored);
    if (sqlite3_bind_int(statement, index, isOne ? 1 : 0) != SQLITE_OK) fail();
    return {false, isOne};
  }
  bind(statement, index, stored);
  return {false, stored.kind == JsonValue::Kind::Number && stored.number == 1};
}

sqlite3_stmt* NovelRestoreWriter::upsertStatement(const BackupNovel& novel) {
  std::string present(plan.novelColumns.size(), '0');
  for (size_t i = 0; i < present.size(); i++) {
    if (!novel.values[i].isMissing()) present[i] = '1';
  }
  Statement& statement = upsertNovel[present];
  if (!statement) {
    std::string updates;
    for (size_t i = 0; i < present.size(); i++) {
      if (present[i] == '0') continue;
      const std::string name = "\"" + plan.novelColumns[i].name + "\"";
      updates += (updates.empty() ? "" : ", ") + name + " = excluded." + name;
    }
    statement = prepare(
        "INSERT INTO Novel " + columnList(plan.novelColumns) +
        " ON CONFLICT (\"path\", \"pluginId\") DO UPDATE SET " + updates);
  }
  return statement.get();
}

void NovelRestoreWriter::begin() {
  execute("BEGIN IMMEDIATE");
}

void NovelRestoreWriter::commit() {
  execute("COMMIT");
}

void NovelRestoreWriter::rollback() {
  if (sqlite3_get_autocommit(connection.get()) == 0) execute("ROLLBACK");
}

int64_t NovelRestoreWriter::write(BackupNovel& novel) {
  run(savepoint.get());
  try {
    const int64_t id = restore(novel);
    run(release.get());
    return id;
  } catch (const SqliteError&) {
    // SQLite may already have ended the whole transaction (for example when
    // the disk is full); the savepoint is then gone and this throws.
    execute("ROLLBACK TO restore_novel");
    execute("RELEASE restore_novel");
    return -1;
  }
}

int64_t NovelRestoreWriter::restore(BackupNovel& novel) {
  sqlite3_stmt* upsert = upsertStatement(novel);
  for (size_t i = 0; i < plan.novelColumns.size(); i++) {
    bindColumn(upsert, static_cast<int>(i) + 1, plan.novelColumns[i], novel.values[i]);
  }
  run(upsert);

  // Novels are matched by their source, not by the id they had in the backup.
  bind(selectNovelId.get(), 1, JsonValue::ofString(novel.path));
  bind(selectNovelId.get(), 2, JsonValue::ofString(novel.pluginId));
  const bool found = sqlite3_step(selectNovelId.get()) == SQLITE_ROW;
  const int64_t novelId = found ? sqlite3_column_int64(selectNovelId.get(), 0) : 0;
  if (sqlite3_reset(selectNovelId.get()) != SQLITE_OK) fail();
  if (!found) throw SqliteError("The restored novel was not found");

  const JsonValue& cover = novel.values[plan.novelColumn("cover")];
  if (cover.isString() && startsWith(cover.string(), plan.novelStorageUri + "/")) {
    const std::string_view uri = cover.string();
    const size_t suffix = uri.find_first_of("?#");
    std::string restored = plan.novelStorageUri + "/";
    restored += novel.pluginId;
    restored += "/" + std::to_string(novelId) + "/cover.png";
    if (suffix != std::string_view::npos) restored += uri.substr(suffix);
    bind(updateCover.get(), 1, JsonValue::ofString(restored));
    sqlite3_bind_int64(updateCover.get(), 2, novelId);
    run(updateCover.get());
  }

  sqlite3_bind_int64(deleteChapters.get(), 1, novelId);
  run(deleteChapters.get());
  if (sqlite3_changes(connection.get()) > 0) {
    sqlite3_bind_int64(resetStats.get(), 1, novelId);
    run(resetStats.get());
  }

  int64_t downloaded = 0;
  int64_t unread = 0;
  bool hasReadTime = false;
  bool hasUpdatedTime = false;
  novel.restoredChapterIds.clear();
  const int width = static_cast<int>(plan.chapterColumns.size());
  sqlite3_stmt* insert = insertChapter.get();
  sqlite3_bind_int64(insert, chapterNovelIdColumn + 1, novelId);
  for (size_t row = 0; row < novel.chapterCount; row++) {
    const JsonValue* values = &novel.chapters[row * width];
    for (int column = 0; column < width; column++) {
      if (column == chapterNovelIdColumn) continue;
      const Stored stored =
          bindColumn(insert, column + 1, plan.chapterColumns[column], values[column]);
      if (column == chapterIsDownloadedColumn) downloaded += stored.isOne;
      if (column == chapterUnreadColumn) unread += stored.isOne;
      if (column == chapterReadTimeColumn) hasReadTime |= !stored.isNull;
      if (column == chapterUpdatedTimeColumn) hasUpdatedTime |= !stored.isNull;
    }
    run(insert);
    if (!novel.backupChapterIds.empty()) {
      novel.restoredChapterIds.push_back(
          static_cast<double>(sqlite3_last_insert_rowid(connection.get())));
    }
  }

  if (novel.chapterCount > 0) {
    sqlite3_stmt* stats = updateStats[hasUpdatedTime][hasReadTime].get();
    sqlite3_bind_int64(stats, 1, static_cast<int64_t>(novel.chapterCount));
    sqlite3_bind_int64(stats, 2, downloaded);
    sqlite3_bind_int64(stats, 3, unread);
    sqlite3_bind_int64(stats, 4, novelId);
    run(stats);
  }
  return novelId;
}

} // namespace lnreader::restore
