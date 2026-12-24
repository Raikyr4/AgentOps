import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AppUpdateInfo, BrowserActivity, BrowserState, LoginProgressEvent, AgentOpsApi, RunEvent, SonarState } from '../shared/api.ts';

const call = (canal: string) => (...args: unknown[]) => ipcRenderer.invoke(canal, ...args);

const METODOS = [
  'session', 'signIn', 'signOut',
  'agentFolders', 'addAgentFolder', 'removeAgentFolder', 'defaultRepoDir', 'cloneRepo', 'createRepo', 'useRepo', 'config', 'repoStatus', 'loadUpdates', 'pushChanges',
  'saveAgent', 'saveWorkflow', 'deleteConfigFile', 'saveSkill', 'deleteSkill',
  'projects', 'projectBranch', 'addProject', 'renameProject', 'deleteProject',
  'chats', 'agentChats', 'createChat', 'createAgentChat', 'updateChat', 'deleteChat', 'messages', 'searchMessages', 'fileDiff', 'send', 'rerun', 'cancel', 'running', 'liveState', 'queue', 'unqueue', 'steerNow',
  'pause', 'discardPause', 'confirmProposal',
  'pendingApproval', 'answerApproval', 'answerQuestion', 'nativeSkills', 'approvalCommands', 'setApprovalCommands', 'readFolders', 'setReadFolders',
  'accounts', 'accountStatus', 'addAccount', 'removeAccount', 'renameAccount', 'setDefaultAccount', 'loginAccount', 'loginSubmit', 'loginCancel', 'logoutAccount',
  'cliVersions', 'updateCli', 'engines', 'models', 'usage', 'autoSwitch', 'setAutoSwitch', 'permissionCeiling', 'setPermissionCeiling',
  'pickAttachments', 'stageAttachments', 'stageAttachmentData', 'openTarget', 'resolveTarget',
  'pickFolder', 'openPath', 'appUpdate', 'installUpdate',
  'githubStatus', 'githubUseMachine', 'githubSaveToken', 'githubDisconnect', 'githubRepos',
  'schedules', 'scheduleRuns', 'saveSchedule', 'deleteSchedule', 'runSchedule',
  'logsConfig', 'saveLogsConfig', 'testLogs', 'detectLogFields', 'collectLogs', 'stopCollectLogs', 'analyzeLogs', 'logsOverview',
  'logSignature', 'logEnvironments', 'logInventory', 'refreshInventory', 'logClients', 'importCatalog', 'clearCatalog', 'environmentSignatures', 'setFindingStatus', 'silenceSignature', 'removeNoiseRule',
  'investigateLog', 'createBugTeam', 'logsBriefPreview', 'logsEnvironmentOptions',
  'logsPanel', 'logsSignaturePage', 'logsRetentionState', 'logsRetentionPreview', 'logsCleanupNow', 'logsDeletePreview', 'logsDelete',
  'sonarConfig', 'saveSonarConfig', 'testSonar', 'sonarRemoteProjects', 'syncSonar', 'stopSyncSonar', 'sonarOverview', 'sonarProject',
  'sonarBriefPreview', 'investigateSonar', 'sonarIssueUrl',
  'iconPrefs', 'setErrorIcon', 'setClientIcon',
  'browserState', 'browserLayout', 'browserCover', 'browserNewTab', 'browserCloseTab', 'browserSelectTab', 'browserNavigate', 'browserGo', 'browserFocus',
  'browserSetFollow', 'browserAddFavorite', 'browserRemoveFavorite', 'browserRevoke', 'browserOpenExternal', 'browserDevTools', 'browserClearData',
  'browserSetRules', 'createSupportTeam', 'supportTeamPlan', 'supportProfile', 'listCases', 'pythonStatus',
  'hubStatus', 'hubSaveServer', 'hubForgetServer', 'hubProducts', 'hubCreateProduct', 'hubHighlights', 'hubItems', 'hubItem', 'hubFiles',
  'hubComments', 'hubComment', 'hubDeleteComment', 'hubRate', 'hubUnpublish', 'hubPublishPreview', 'hubPublish', 'hubInstallPlan', 'hubInstall', 'hubInstalled',
] as const;

const api = Object.fromEntries(METODOS.map((m) => [m, call(m)])) as unknown as AgentOpsApi;
// O renderer em sandbox não vê o caminho de um File: só o preload consegue.
api.pathForFile = (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } };
api.onRunEvent = (fn) => {
  const h = (_: unknown, ev: RunEvent) => fn(ev);
  ipcRenderer.on('run-event', h);
  return () => ipcRenderer.removeListener('run-event', h);
};

api.onOpenChat = (fn) => {
  const h = (_: unknown, ev: Parameters<typeof fn>[0]) => fn(ev);
  ipcRenderer.on('open-chat', h);
  return () => ipcRenderer.removeListener('open-chat', h);
};

api.onLoginProgress = (fn) => {
  const h = (_: unknown, ev: LoginProgressEvent) => fn(ev);
  ipcRenderer.on('login-progress', h);
  return () => ipcRenderer.removeListener('login-progress', h);
};

api.onAppUpdate = (fn) => {
  const h = (_: unknown, info: AppUpdateInfo) => fn(info);
  ipcRenderer.on('app-update', h);
  return () => ipcRenderer.removeListener('app-update', h);
};

api.onUsageChanged = (fn) => {
  const h = () => fn();
  ipcRenderer.on('usage-changed', h);
  return () => ipcRenderer.removeListener('usage-changed', h);
};

api.onSchedulesChanged = (fn) => {
  const h = () => fn();
  ipcRenderer.on('schedules-changed', h);
  return () => ipcRenderer.removeListener('schedules-changed', h);
};

api.onLogsChanged = (fn) => {
  const h = () => fn();
  ipcRenderer.on('logs-changed', h);
  return () => ipcRenderer.removeListener('logs-changed', h);
};

api.onLogsProgress = (fn) => {
  const h = (_e: unknown, estado: { coletando: boolean; progresso?: string }) => fn(estado);
  ipcRenderer.on('logs-progress', h);
  return () => ipcRenderer.removeListener('logs-progress', h);
};

api.onSonarChanged = (fn) => {
  const h = () => fn();
  ipcRenderer.on('sonar-changed', h);
  return () => ipcRenderer.removeListener('sonar-changed', h);
};

api.onSonarProgress = (fn) => {
  const h = (_e: unknown, estado: SonarState) => fn(estado);
  ipcRenderer.on('sonar-progress', h);
  return () => ipcRenderer.removeListener('sonar-progress', h);
};

api.onOpenLogs = (fn) => {
  const h = () => fn();
  ipcRenderer.on('open-logs', h);
  return () => ipcRenderer.removeListener('open-logs', h);
};

api.onBrowserState = (fn) => {
  const h = (_e: unknown, estado: BrowserState) => fn(estado);
  ipcRenderer.on('browser-state', h);
  return () => ipcRenderer.removeListener('browser-state', h);
};

api.onBrowserActivity = (fn) => {
  const h = (_e: unknown, ev: BrowserActivity) => fn(ev);
  ipcRenderer.on('browser-activity', h);
  return () => ipcRenderer.removeListener('browser-activity', h);
};

api.onBrowserFocusAddress = (fn) => {
  const h = () => fn();
  ipcRenderer.on('browser-focus-address', h);
  return () => ipcRenderer.removeListener('browser-focus-address', h);
};

api.onBrowserToggleDock = (fn) => {
  const h = () => fn();
  ipcRenderer.on('browser-toggle-dock', h);
  return () => ipcRenderer.removeListener('browser-toggle-dock', h);
};

contextBridge.exposeInMainWorld('agentops', api);
