#pragma once

#include <folly/dynamic.h>
#include <react/renderer/components/NitroChapterListSpec/EventEmitters.h>
#include <react/renderer/components/NitroChapterListSpec/Props.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {

JSI_EXPORT extern const char LNChapterListViewComponentName[];

/** Where the header is on screen; sent by `ListHostView.reportHeaderTop`. */
struct LNChapterListViewState {
  /** Top of the header, in dp from the top of the list. Negative once scrolled. */
  Float headerTop{0};

  LNChapterListViewState() = default;
  LNChapterListViewState(const LNChapterListViewState & /*previous*/, folly::dynamic data)
      : headerTop(static_cast<Float>(data["headerTop"].getDouble())) {}

  folly::dynamic getDynamic() const {
    return folly::dynamic::object("headerTop", headerTop);
  }
};

/**
 * RecyclerView scrolls the header natively, while Yoga keeps its frame at the
 * top of the list. `measure()` and Pressable's press area come from the shadow
 * tree, so they need the header's scrolled position from here, the way
 * ScrollView's shadow node provides its own.
 */
class LNChapterListViewShadowNode final : public ConcreteViewShadowNode<
                                              LNChapterListViewComponentName,
                                              LNChapterListViewProps,
                                              LNChapterListViewEventEmitter,
                                              LNChapterListViewState> {
 public:
  using ConcreteViewShadowNode::ConcreteViewShadowNode;

  Point getContentOriginOffset(bool includeTransform) const override;
};

using LNChapterListViewComponentDescriptor =
    ConcreteComponentDescriptor<LNChapterListViewShadowNode>;

} // namespace facebook::react
