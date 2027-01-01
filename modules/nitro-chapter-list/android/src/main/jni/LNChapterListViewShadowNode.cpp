#include "LNChapterListViewShadowNode.h"

namespace facebook::react {

const char LNChapterListViewComponentName[] = "LNChapterListView";

Point LNChapterListViewShadowNode::getContentOriginOffset(bool includeTransform) const {
  auto transform = includeTransform ? getTransform() : Transform::Identity();
  // w = 0: the caller already applied the transform's translation.
  auto offset = transform * Vector{.x = 0, .y = getStateData().headerTop, .z = 0, .w = 0};
  return {.x = offset.x, .y = offset.y};
}

} // namespace facebook::react
