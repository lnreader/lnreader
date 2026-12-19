import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';
import { AppRegistry, I18nManager } from 'react-native';
import { i18n } from './src/i18n/translations';
import { registerInProcessTaskRunner } from './modules/native-background-tasks';
import { runHeadlessBackgroundTask } from './src/services/backgroundTasks';
import { installJsCrashHandler } from './src/services/crashLogs/installJsCrashHandler';

installJsCrashHandler();

AppRegistry.registerHeadlessTask(
  'LNReaderBackgroundTask',
  () => runHeadlessBackgroundTask,
);
// iOS runs tasks in the app process
registerInProcessTaskRunner(taskId => runHeadlessBackgroundTask({ taskId }));

const isRTL = i18n.locale.startsWith('ar') || i18n.locale.startsWith('he');
I18nManager.allowRTL(isRTL);
I18nManager.forceRTL(isRTL);

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
