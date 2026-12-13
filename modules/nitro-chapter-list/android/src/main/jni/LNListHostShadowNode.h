#pragma once

#include <jsi/jsi.h>
#include <react/renderer/components/NitroChapterListSpec/EventEmitters.h>
#include <react/renderer/components/NitroChapterListSpec/Props.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/graphics/Transform.h>

#include "LNListHostState.h"

namespace facebook::react {

JSI_EXPORT extern const char LNChapterListViewComponentName[];
JSI_EXPORT extern const char LNGroupedChapterListViewComponentName[];

/*
 * Shadow node of the native lists that host a React header. Offsets the
 * header by the list's scroll position, the way ScrollViewShadowNode offsets
 * its content, so `measure` and JS hit testing (Pressable's press rect) see
 * the header where it is on screen.
 */
template <const char *concreteComponentName, typename PropsT, typename EventEmitterT>
class LNListHostShadowNode final
    : public ConcreteViewShadowNode<concreteComponentName, PropsT, EventEmitterT, LNListHostState> {
  using Base = ConcreteViewShadowNode<concreteComponentName, PropsT, EventEmitterT, LNListHostState>;

 public:
  using Base::Base;

  Point getContentOriginOffset(bool includeTransform) const override {
    auto contentOffset = this->getStateData().contentOffset;
    auto transform = includeTransform ? this->getTransform() : Transform::Identity();
    auto result = transform * Vector{.x = -contentOffset.x, .y = -contentOffset.y, .z = 0.0f, .w = 1.0f};
    return {.x = result.x, .y = result.y};
  }
};

using LNChapterListViewShadowNode =
    LNListHostShadowNode<LNChapterListViewComponentName, LNChapterListViewProps, LNChapterListViewEventEmitter>;

using LNGroupedChapterListViewShadowNode = LNListHostShadowNode<
    LNGroupedChapterListViewComponentName,
    LNGroupedChapterListViewProps,
    LNGroupedChapterListViewEventEmitter>;

} // namespace facebook::react
