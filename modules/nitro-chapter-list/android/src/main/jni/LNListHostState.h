#pragma once

#include <react/renderer/graphics/Float.h>
#include <react/renderer/graphics/Point.h>

#ifdef RN_SERIALIZABLE_STATE
#include <folly/dynamic.h>
#endif

namespace facebook::react {

/*
 * How far the list has moved its React child (the header) from the frame
 * Yoga gave it, in dp: the RecyclerView scrolls the header item natively, so
 * Fabric alone would measure and hit-test the header where it was unscrolled.
 * Positive y: the header sits higher than its Yoga frame. Sent from
 * ListHostView, like ScrollView's content offset.
 */
class LNListHostState final {
 public:
  LNListHostState() = default;

  Point contentOffset{};

#ifdef RN_SERIALIZABLE_STATE
  LNListHostState(const LNListHostState & /*previousState*/, folly::dynamic data)
      : contentOffset(
            {static_cast<Float>(data["contentOffsetX"].asDouble()),
             static_cast<Float>(data["contentOffsetY"].asDouble())}) {}

  folly::dynamic getDynamic() const {
    return folly::dynamic::object("contentOffsetX", contentOffset.x)("contentOffsetY", contentOffset.y);
  }
#endif
};

} // namespace facebook::react
