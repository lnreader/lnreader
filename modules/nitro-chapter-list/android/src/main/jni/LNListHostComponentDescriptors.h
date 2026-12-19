#pragma once

#include <react/renderer/core/ConcreteComponentDescriptor.h>

#include "LNListHostShadowNode.h"

namespace facebook::react {

using LNChapterListViewComponentDescriptor = ConcreteComponentDescriptor<LNChapterListViewShadowNode>;
using LNGroupedChapterListViewComponentDescriptor = ConcreteComponentDescriptor<LNGroupedChapterListViewShadowNode>;

} // namespace facebook::react
