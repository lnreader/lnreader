import AVFoundation
import ExpoModulesCore
import MediaPlayer
import UIKit

/// iOS has no volume button API
/// This restores the volume after each press so it turns the page
/// The hidden MPVolumeView sets the volume and hides the HUD
public class NativeVolumeButtonListenerModule: Module {
  private var isActive = false
  private var volumeObservation: NSKeyValueObservation?
  private var volumeView: MPVolumeView?
  private var baselineVolume: Float = 0.5
  private var isRestoringVolume = false

  public func definition() -> ModuleDefinition {
    Name("NativeVolumeButtonListener")

    Events("VolumeUp", "VolumeDown", "PageUp", "PageDown")

    Function("setActive") { (active: Bool) in
      DispatchQueue.main.async {
        active ? self.start() : self.stop()
      }
    }

    OnAppEntersForeground {
      if self.isActive {
        self.stop()
        self.start()
      }
    }

    OnDestroy {
      DispatchQueue.main.async {
        self.stop()
      }
    }
  }

  private func start() {
    isActive = true
    guard volumeObservation == nil else { return }

    let session = AVAudioSession.sharedInstance()
    // Volume changes need an active session
    // Mix with other audio and keep TTS's own category
    if session.category == .soloAmbient {
      try? session.setCategory(.ambient, options: [.mixWithOthers])
    }
    try? session.setActive(true)

    // Stay off the limits so both buttons register
    baselineVolume = min(max(session.outputVolume, 0.1), 0.9)
    attachVolumeView()
    if session.outputVolume != baselineVolume {
      setSystemVolume(baselineVolume)
    }

    volumeObservation = session.observe(\.outputVolume, options: [.new, .old]) { [weak self] _, change in
      guard let self, let newValue = change.newValue else { return }
      DispatchQueue.main.async {
        self.handleVolumeChange(newValue)
      }
    }
  }

  private func stop() {
    isActive = false
    volumeObservation?.invalidate()
    volumeObservation = nil
    volumeView?.removeFromSuperview()
    volumeView = nil
  }

  private func handleVolumeChange(_ volume: Float) {
    guard isActive else { return }
    if isRestoringVolume {
      if abs(volume - baselineVolume) < 0.001 {
        isRestoringVolume = false
      }
      return
    }
    if abs(volume - baselineVolume) < 0.001 { return }
    sendEvent(volume > baselineVolume ? "VolumeUp" : "VolumeDown", [:])
    setSystemVolume(baselineVolume)
  }

  private func setSystemVolume(_ volume: Float) {
    guard let slider = volumeView?.subviews.compactMap({ $0 as? UISlider }).first else { return }
    isRestoringVolume = true
    slider.value = volume
    slider.sendActions(for: .valueChanged)
    // Clear the flag even if the restore fires no KVO
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
      self?.isRestoringVolume = false
    }
  }

  private func attachVolumeView() {
    guard volumeView == nil, let window = keyWindow() else { return }
    let view = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
    view.alpha = 0.01
    view.isUserInteractionEnabled = false
    window.addSubview(view)
    volumeView = view
  }

  private func keyWindow() -> UIWindow? {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow }
  }
}
