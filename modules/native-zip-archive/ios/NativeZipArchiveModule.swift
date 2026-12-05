import ExpoModulesCore
import Foundation
import ZIPFoundation

final class ZipArchiveException: GenericException<(code: String, message: String)> {
  override var code: String { param.code }
  override var reason: String { param.message }
}

private func zipError(_ code: String, _ message: String) -> ZipArchiveException {
  ZipArchiveException((code: code, message: message))
}

private let maxEntryBytes = 1024 * 1024
// Android's size limit for readArchiveFile during a restore
private let maxArchiveFileBytes = 16 * 1024 * 1024

private func resolveFileURL(_ path: String) -> URL {
  if path.hasPrefix("file://") {
    if let url = URL(string: path), url.isFileURL {
      return url
    }
    return URL(fileURLWithPath: String(path.dropFirst("file://".count)))
  }
  return URL(fileURLWithPath: path)
}

/// Normalises an entry path and rejects ones escaping the destination
private func relativeEntryPath(_ entryName: String) throws -> String {
  var parts: [String] = []
  for part in entryName.split(separator: "/", omittingEmptySubsequences: false) {
    switch part {
    case "", ".":
      continue
    case "..":
      guard !parts.isEmpty else {
        throw zipError("UNZIP_FAILED", "ZIP entry is outside the destination directory: \(entryName)")
      }
      parts.removeLast()
    default:
      parts.append(String(part))
    }
  }
  return parts.joined(separator: "/")
}

private func readBounded(_ archive: Archive, _ entry: Entry, limit: Int) throws -> String {
  var data = Data()
  _ = try archive.extract(entry, skipCRC32: false) { chunk in
    data.append(chunk)
    if data.count > limit {
      throw zipError("ENTRY_TOO_LARGE", "Entry is too large")
    }
  }
  return String(decoding: data, as: UTF8.self)
}

private func extractAll(_ archive: Archive, to destination: URL) throws {
  let fileManager = FileManager.default
  try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
  for entry in archive where entry.type == .file {
    let path = try relativeEntryPath(entry.path)
    if path.isEmpty { continue }
    let outputURL = destination.appendingPathComponent(path)
    try fileManager.createDirectory(
      at: outputURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    if fileManager.fileExists(atPath: outputURL.path) {
      try fileManager.removeItem(at: outputURL)
    }
    _ = try archive.extract(entry, to: outputURL)
  }
}

private func zipDirectory(_ sourceDir: URL, to zipURL: URL) throws {
  let fileManager = FileManager.default
  if fileManager.fileExists(atPath: zipURL.path) {
    try fileManager.removeItem(at: zipURL)
  }
  let archive = try Archive(url: zipURL, accessMode: .create)
  let basePath = sourceDir.standardizedFileURL.path
  guard let enumerator = fileManager.enumerator(
    at: sourceDir,
    includingPropertiesForKeys: [.isRegularFileKey]
  ) else {
    return
  }
  for case let fileURL as URL in enumerator {
    let isFile = (try? fileURL.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) ?? false
    guard isFile == true else { continue }
    var relativePath = fileURL.standardizedFileURL.path
    if relativePath.hasPrefix(basePath) {
      relativePath.removeFirst(basePath.count)
    }
    relativePath = relativePath.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    try archive.addEntry(with: relativePath, relativeTo: sourceDir, compressionMethod: .deflate)
  }
}

/// Kept open so a restore reads entries without extracting
/// ZIPFoundation archives aren't thread-safe
private final class OpenArchive {
  let archive: Archive
  let files: [String: Entry]
  let directories: [String: Set<String>]
  let lock = NSLock()

  init(archive: Archive) throws {
    var files: [String: Entry] = [:]
    var directories: [String: Set<String>] = [:]
    for entry in archive where entry.type == .file {
      let path = try relativeEntryPath(entry.path)
      if path.isEmpty { continue }
      files[path] = entry
      var child = path
      while let slash = child.lastIndex(of: "/") {
        let parent = String(child[..<slash])
        directories[parent, default: []].insert(child)
        child = parent
      }
      directories["", default: []].insert(child)
    }
    self.archive = archive
    self.files = files
    self.directories = directories
  }

  func withLock<T>(_ body: () throws -> T) rethrows -> T {
    lock.lock()
    defer { lock.unlock() }
    return try body()
  }

  func file(_ path: String) throws -> Entry {
    guard let entry = files[try relativeEntryPath(path)] else {
      throw zipError("ENOENT", "No archive entry: \(path)")
    }
    return entry
  }
}

public class NativeZipArchiveModule: Module {
  private var openArchives: [Int: OpenArchive] = [:]
  private var nextHandle = 0
  private let handlesLock = NSLock()

  private func openArchive(_ handle: Int) throws -> OpenArchive {
    handlesLock.lock()
    defer { handlesLock.unlock() }
    guard let archive = openArchives[handle] else {
      throw zipError("READ_ARCHIVE_FAILED", "Archive is not open")
    }
    return archive
  }

  public func definition() -> ModuleDefinition {
    Name("NativeZipArchive")

    AsyncFunction("unzip") { (sourceFilePath: String, distDirPath: String) in
      do {
        let archive = try Archive(url: resolveFileURL(sourceFilePath), accessMode: .read)
        try extractAll(archive, to: resolveFileURL(distDirPath))
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("UNZIP_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("readEntry") { (sourcePath: String, entryName: String) -> String? in
      do {
        let archive = try Archive(url: resolveFileURL(sourcePath), accessMode: .read)
        guard let entry = archive[entryName] else { return nil }
        return try readBounded(archive, entry, limit: maxEntryBytes)
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("READ_ENTRY_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("openArchive") { (sourcePath: String) -> Int in
      let opened: OpenArchive
      do {
        opened = try OpenArchive(
          archive: try Archive(url: resolveFileURL(sourcePath), accessMode: .read)
        )
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("OPEN_ARCHIVE_FAILED", error.localizedDescription)
      }
      self.handlesLock.lock()
      defer { self.handlesLock.unlock() }
      self.nextHandle += 1
      self.openArchives[self.nextHandle] = opened
      return self.nextHandle
    }

    AsyncFunction("closeArchive") { (handle: Int) in
      self.handlesLock.lock()
      defer { self.handlesLock.unlock() }
      self.openArchives.removeValue(forKey: handle)
    }

    AsyncFunction("archiveEntryExists") { (handle: Int, path: String) -> Bool in
      let archive = try self.openArchive(handle)
      let relativePath = try relativeEntryPath(path)
      return archive.files[relativePath] != nil || archive.directories[relativePath] != nil
    }

    AsyncFunction("archiveEntrySize") { (handle: Int, path: String) -> Double in
      Double(try self.openArchive(handle).file(path).uncompressedSize)
    }

    AsyncFunction("readArchiveDir") { (handle: Int, path: String) -> [[String: Any]] in
      let archive = try self.openArchive(handle)
      guard let children = archive.directories[try relativeEntryPath(path)] else {
        throw zipError("ENOENT", "No archive folder: \(path)")
      }
      return children.map { child in
        [
          "name": child.split(separator: "/").last.map(String.init) ?? child,
          "path": child,
          "isDirectory": archive.directories[child] != nil,
        ]
      }
    }

    AsyncFunction("readArchiveFile") { (handle: Int, path: String) -> String in
      let archive = try self.openArchive(handle)
      let entry = try archive.file(path)
      do {
        return try archive.withLock {
          try readBounded(archive.archive, entry, limit: maxArchiveFileBytes)
        }
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("READ_ARCHIVE_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("extractArchiveFile") { (handle: Int, path: String, destPath: String) in
      let archive = try self.openArchive(handle)
      let entry = try archive.file(path)
      let destination = resolveFileURL(destPath)
      do {
        try archive.withLock {
          let fileManager = FileManager.default
          try fileManager.createDirectory(
            at: destination.deletingLastPathComponent(),
            withIntermediateDirectories: true
          )
          if fileManager.fileExists(atPath: destination.path) {
            try fileManager.removeItem(at: destination)
          }
          _ = try archive.archive.extract(entry, to: destination)
        }
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("EXTRACT_ARCHIVE_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("zip") { (sourceDirPath: String, zipFilePath: String) in
      do {
        try zipDirectory(resolveFileURL(sourceDirPath), to: resolveFileURL(zipFilePath))
      } catch {
        throw zipError("ZIP_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("remoteUnzip") { (distDirPath: String, urlString: String, headers: [String: String]) async throws -> String? in
      guard let url = URL(string: urlString) else {
        throw zipError("REMOTE_UNZIP_FAILED", "Invalid URL: \(urlString)")
      }
      var request = URLRequest(url: url)
      request.httpMethod = "GET"
      headers.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
      do {
        let (downloadedURL, response) = try await URLSession.shared.download(for: request)
        defer { try? FileManager.default.removeItem(at: downloadedURL) }
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
          throw zipError("REMOTE_UNZIP_FAILED", "Network request failed")
        }
        let archive = try Archive(url: downloadedURL, accessMode: .read)
        try extractAll(archive, to: resolveFileURL(distDirPath))
        return nil
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("REMOTE_UNZIP_FAILED", error.localizedDescription)
      }
    }

    AsyncFunction("remoteZip") { (sourceDirPath: String, urlString: String, headers: [String: String]) async throws -> String in
      guard let url = URL(string: urlString) else {
        throw zipError("REMOTE_ZIP_FAILED", "Invalid URL: \(urlString)")
      }
      let zipURL = FileManager.default.temporaryDirectory
        .appendingPathComponent("lnreader-\(UUID().uuidString).zip")
      defer { try? FileManager.default.removeItem(at: zipURL) }
      do {
        try zipDirectory(resolveFileURL(sourceDirPath), to: zipURL)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        headers.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
        let (data, response) = try await URLSession.shared.upload(for: request, fromFile: zipURL)
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
          throw zipError("REMOTE_ZIP_FAILED", "Network request failed")
        }
        return String(decoding: data, as: UTF8.self)
      } catch let error as ZipArchiveException {
        throw error
      } catch {
        throw zipError("REMOTE_ZIP_FAILED", error.localizedDescription)
      }
    }
  }
}
