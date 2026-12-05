import Compression
import ExpoModulesCore
import Foundation
import UIKit
import UniformTypeIdentifiers

final class FileOperationException: GenericException<(code: String, message: String)> {
  override var code: String { param.code }
  override var reason: String { param.message }
}

private func fileError(_ code: String, _ message: String) -> FileOperationException {
  FileOperationException((code: code, message: message))
}

/// Takes plain paths or file:// URLs from pickers
private func resolveFileURL(_ path: String) -> URL {
  if path.hasPrefix("file://") {
    if let url = URL(string: path), url.isFileURL {
      return url
    }
    return URL(fileURLWithPath: String(path.dropFirst("file://".count)))
  }
  return URL(fileURLWithPath: path)
}

private final class DocumentPickerHandler: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private var completion: ((URL?) -> Void)?

  init(completion: @escaping (URL?) -> Void) {
    self.completion = completion
  }

  private func finish(_ url: URL?) {
    completion?(url)
    completion = nil
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls.first)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(nil)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(nil)
  }
}

/// Picked folders outside the sandbox need an open security scope
/// Access lasts one launch unless a bookmark is kept
private enum ScopedDirectories {
  private static let defaultsKey = "NativeFile.directoryBookmarks"
  private static let maxBookmarks = 16
  private static var openURLs: [URL] = []
  private static let lock = NSLock()

  static func restore() {
    lock.lock()
    defer { lock.unlock() }
    guard openURLs.isEmpty else { return }
    let bookmarks = UserDefaults.standard.array(forKey: defaultsKey) as? [Data] ?? []
    for bookmark in bookmarks {
      var isStale = false
      if let url = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &isStale),
         url.startAccessingSecurityScopedResource() {
        openURLs.append(url)
      }
    }
  }

  static func remember(_ url: URL) {
    lock.lock()
    defer { lock.unlock() }
    if url.startAccessingSecurityScopedResource() {
      openURLs.append(url)
    }
    guard let bookmark = try? url.bookmarkData() else { return }
    var bookmarks = UserDefaults.standard.array(forKey: defaultsKey) as? [Data] ?? []
    bookmarks.append(bookmark)
    UserDefaults.standard.set(Array(bookmarks.suffix(maxBookmarks)), forKey: defaultsKey)
  }
}

public class NativeFileModule: Module {
  private var pickerHandler: DocumentPickerHandler?

  public func definition() -> ModuleDefinition {
    Name("NativeFile")

    OnCreate {
      ScopedDirectories.restore()
    }

    Constant("DocumentDirectoryPath") {
      // Private app data, like Android's internal files
      let url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      return url.path
    }

    Constant("ExternalDirectoryPath") {
      // Visible in the Files app, like Android's external files
      FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].path
    }

    Constant("ExternalCachesDirectoryPath") {
      FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].path
    }

    AsyncFunction("createDocument") { (filename: String, mimeType: String, promise: Promise) in
      _ = mimeType
      self.presentPicker(
        UIDocumentPickerViewController(forOpeningContentTypes: [.folder]),
        promise: promise
      ) { url in
        ScopedDirectories.remember(url)
        return url.appendingPathComponent(filename).absoluteString
      }
    }.runOnQueue(.main)

    AsyncFunction("pickDocument") { (mimeType: String, promise: Promise) in
      let type = UTType(mimeType: mimeType) ?? .item
      self.presentPicker(
        UIDocumentPickerViewController(forOpeningContentTypes: [type], asCopy: true),
        promise: promise
      ) { url in
        url.absoluteString
      }
    }.runOnQueue(.main)

    AsyncFunction("pickDirectory") { (promise: Promise) in
      self.presentPicker(
        UIDocumentPickerViewController(forOpeningContentTypes: [.folder]),
        promise: promise
      ) { url in
        ScopedDirectories.remember(url)
        return [
          "uri": url.absoluteString,
          "name": url.lastPathComponent.isEmpty ? "Selected folder" : url.lastPathComponent,
        ]
      }
    }.runOnQueue(.main)

    AsyncFunction("writeFile") { (path: String, content: String) in
      do {
        try Data(content.utf8).write(to: resolveFileURL(path))
      } catch {
        throw fileError("EIO", "Failed to write '\(path)': \(error.localizedDescription)")
      }
    }

    AsyncFunction("readFile") { (path: String) -> String in
      let url = resolveFileURL(path)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw fileError("ENOENT", "File not found: '\(path)'")
      }
      do {
        return String(decoding: try Data(contentsOf: url), as: UTF8.self)
      } catch {
        throw fileError("EIO", "Failed to read '\(path)': \(error.localizedDescription)")
      }
    }

    AsyncFunction("fileSize") { (path: String) -> Double in
      let url = resolveFileURL(path)
      var isDirectory: ObjCBool = false
      guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory),
            !isDirectory.boolValue else {
        throw fileError("ENOENT", "File not found: '\(path)'")
      }
      let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
      return (attributes[.size] as? NSNumber)?.doubleValue ?? 0
    }

    AsyncFunction("copyFile") { (sourcePath: String, destPath: String) in
      do {
        try self.copyReplacing(from: resolveFileURL(sourcePath), to: resolveFileURL(destPath))
      } catch {
        throw fileError("EIO", "Failed to copy '\(sourcePath)' to '\(destPath)': \(error.localizedDescription)")
      }
    }

    AsyncFunction("copyFileToDirectory") { (sourcePath: String, directoryUri: String, fileName: String, mimeType: String, replace: Bool) -> [String: Any] in
      _ = mimeType
      guard !fileName.isEmpty,
            fileName != ".",
            fileName != "..",
            !fileName.contains("/"),
            !fileName.contains("\\") else {
        throw fileError("EIO", "Invalid destination file name")
      }

      let fileManager = FileManager.default
      let directoryURL = resolveFileURL(directoryUri)
      let sourceURL = resolveFileURL(sourcePath)
      let destinationURL = directoryURL.appendingPathComponent(fileName)
      let stagingURL = directoryURL.appendingPathComponent(".\(fileName).\(UUID().uuidString).tmp")

      var isDirectory: ObjCBool = false
      guard fileManager.fileExists(atPath: directoryURL.path, isDirectory: &isDirectory),
            isDirectory.boolValue else {
        throw fileError("EIO", "Destination directory does not exist: '\(directoryUri)'")
      }
      if fileManager.fileExists(atPath: destinationURL.path) && !replace {
        throw fileError("EIO", "File already exists: \(fileName)")
      }

      defer { try? fileManager.removeItem(at: stagingURL) }
      try fileManager.copyItem(at: sourceURL, to: stagingURL)
      let attributes = try fileManager.attributesOfItem(atPath: stagingURL.path)
      let copiedSize = (attributes[.size] as? NSNumber)?.doubleValue ?? 0

      if fileManager.fileExists(atPath: destinationURL.path) {
        _ = try fileManager.replaceItemAt(destinationURL, withItemAt: stagingURL)
      } else {
        try fileManager.moveItem(at: stagingURL, to: destinationURL)
      }
      return ["uri": destinationURL.path, "size": copiedSize]
    }

    AsyncFunction("moveFile") { (sourcePath: String, destPath: String) in
      let fileManager = FileManager.default
      let sourceURL = resolveFileURL(sourcePath)
      let destinationURL = resolveFileURL(destPath)
      do {
        if fileManager.fileExists(atPath: destinationURL.path) {
          try self.copyReplacing(from: sourceURL, to: destinationURL)
          try fileManager.removeItem(at: sourceURL)
        } else {
          try fileManager.moveItem(at: sourceURL, to: destinationURL)
        }
      } catch {
        throw fileError("EIO", "Failed to move '\(sourcePath)': \(error.localizedDescription)")
      }
    }

    AsyncFunction("exists") { (path: String) -> Bool in
      FileManager.default.fileExists(atPath: resolveFileURL(path).path)
    }

    AsyncFunction("mkdir") { (path: String) in
      let url = resolveFileURL(path)
      var isDirectory: ObjCBool = false
      if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) {
        if !isDirectory.boolValue {
          throw fileError("EIO", "Failed to create directory '\(path)': a file already exists at the directory path")
        }
        return
      }
      try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    AsyncFunction("unlink") { (path: String) in
      let url = resolveFileURL(path)
      guard FileManager.default.fileExists(atPath: url.path) else { return }
      do {
        try FileManager.default.removeItem(at: url)
      } catch {
        throw fileError("EIO", "Failed to delete '\(path)': \(error.localizedDescription)")
      }
    }

    AsyncFunction("readDir") { (directory: String) -> [[String: Any]] in
      let url = resolveFileURL(directory)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw fileError("ENOENT", "Folder does not exist: '\(directory)'")
      }
      let contents = try FileManager.default.contentsOfDirectory(
        at: url,
        includingPropertiesForKeys: [.isDirectoryKey]
      )
      return contents.map { child in
        let isDirectory = (try? child.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
        return [
          "name": child.lastPathComponent,
          "path": child.path,
          "isDirectory": isDirectory ?? false,
        ]
      }
    }

    AsyncFunction("downloadFile") { (url: String, destPath: String, method: String, headers: [String: String], body: String?) async throws in
      guard let requestURL = URL(string: url) else {
        throw fileError("DOWNLOAD_FAILED", "Invalid URL: \(url)")
      }
      var request = URLRequest(url: requestURL)
      request.httpMethod = method.uppercased()
      headers.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
      if request.httpMethod != "GET", let body {
        request.httpBody = Data(body.utf8)
      }

      let data: Data
      let response: URLResponse
      do {
        (data, response) = try await URLSession.shared.data(for: request)
      } catch {
        throw fileError("DOWNLOAD_FAILED", error.localizedDescription)
      }
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
        throw fileError("DOWNLOAD_FAILED", "Failed to download: \(http.statusCode)")
      }
      do {
        try gunzipIfNeeded(data).write(to: resolveFileURL(destPath))
      } catch {
        throw fileError("DOWNLOAD_FAILED", error.localizedDescription)
      }
    }
  }

  private func copyReplacing(from sourceURL: URL, to destinationURL: URL) throws {
    let fileManager = FileManager.default
    if fileManager.fileExists(atPath: destinationURL.path) {
      try fileManager.removeItem(at: destinationURL)
    }
    try fileManager.copyItem(at: sourceURL, to: destinationURL)
  }

  private func presentPicker(
    _ picker: UIDocumentPickerViewController,
    promise: Promise,
    resolve: @escaping (URL) -> Any
  ) {
    guard pickerHandler == nil else {
      promise.reject("EBUSY", "Another document selection is already active")
      return
    }
    guard let presenter = appContext?.utilities?.currentViewController() else {
      promise.reject("ENOACTIVITY", "A visible screen is required to select a document")
      return
    }
    let handler = DocumentPickerHandler { [weak self] url in
      self?.pickerHandler = nil
      if let url {
        promise.resolve(resolve(url))
      } else {
        promise.reject("ECANCELLED", "Document selection was cancelled")
      }
    }
    pickerHandler = handler
    picker.delegate = handler
    picker.allowsMultipleSelection = false
    presenter.present(picker, animated: true) {
      picker.presentationController?.delegate = handler
    }
  }
}

/// Unpacks gzip bodies sent without the header, as Android does
private func gunzipIfNeeded(_ data: Data) -> Data {
  guard data.count > 18, data[data.startIndex] == 0x1f, data[data.startIndex + 1] == 0x8b,
        data[data.startIndex + 2] == 8 else {
    return data
  }
  let bytes = [UInt8](data)
  let flags = bytes[3]
  var offset = 10
  if flags & 0x04 != 0 {
    guard offset + 2 <= bytes.count else { return data }
    offset += 2 + Int(bytes[offset]) + Int(bytes[offset + 1]) << 8
  }
  if flags & 0x08 != 0 {
    while offset < bytes.count && bytes[offset] != 0 { offset += 1 }
    offset += 1
  }
  if flags & 0x10 != 0 {
    while offset < bytes.count && bytes[offset] != 0 { offset += 1 }
    offset += 1
  }
  if flags & 0x02 != 0 { offset += 2 }
  guard offset < bytes.count - 8 else { return data }

  let deflated = Data(bytes[offset..<(bytes.count - 8)])
  guard let inflated = try? (deflated as NSData).decompressed(using: .zlib) else {
    return data
  }
  return inflated as Data
}
