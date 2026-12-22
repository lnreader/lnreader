#pragma once

#include <ReactCommon/JavaTurboModule.h>
#include <ReactCommon/TurboModule.h>
#include <jsi/jsi.h>

/*
 * Replaces codegen's NitroChapterListSpec.h (this directory comes first on
 * the include path): the app's generated autolinking.cpp includes that header
 * and registers the descriptors listed in react-native.config.js, which are
 * ours rather than codegen's (the components are `interfaceOnly`).
 */
#include "LNListHostComponentDescriptors.h"

namespace facebook::react {

JSI_EXPORT
std::shared_ptr<TurboModule> NitroChapterListSpec_ModuleProvider(
    const std::string &moduleName,
    const JavaTurboModule::InitParams &params);

} // namespace facebook::react
