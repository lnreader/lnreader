#pragma once

#include <ReactCommon/JavaTurboModule.h>
#include <ReactCommon/TurboModule.h>
#include <jsi/jsi.h>

// The app's autolinking.cpp includes this header by name, and registers
// LNChapterListViewComponentDescriptor from it.
#include "LNChapterListViewShadowNode.h"

namespace facebook::react {

JSI_EXPORT
std::shared_ptr<TurboModule> NitroChapterListSpec_ModuleProvider(
    const std::string &moduleName,
    const JavaTurboModule::InitParams &params);

} // namespace facebook::react
