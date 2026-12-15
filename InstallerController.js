/** Funções públicas do instalador chamadas pelo menu e pela interface HTML. */
function prepareOfficialInstallerTemplate() {
  var state = InstallerService.prepareOfficialTemplate();
  SpreadsheetApp.getUi().alert('Instalador preparado', 'A planilha foi preparada como matriz oficial do instalador. Distribua somente esta matriz e nunca execute a instalação nela.', SpreadsheetApp.getUi().ButtonSet.OK);
  return state;
}

function showInstaller() {
  var state = InstallerService.getState();
  if (!state.templatePrepared) {
    SpreadsheetApp.getUi().alert('Instalador não preparado', 'Esta planilha não contém a identificação segura da matriz oficial.', SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
  if (state.isTemplate) {
    SpreadsheetApp.getUi().alert('Instalação bloqueada', 'Esta é a planilha original do instalador. Clique em FAZER UMA CÓPIA na aba INSTALAÇÃO e execute o instalador dentro da cópia.', SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
  var template = HtmlService.createTemplateFromFile('InstallerUi');
  template.initialMode = 'INSTALL';
  template.ownerEmail = state.ownerEmail || 'Não identificado';
  template.buildVersion = state.version || CONFIG.BUILD_VERSION || '';
  template.schemaVersion = state.schemaVersion || (CONFIG.INSTALLATION || {}).SCHEMA_VERSION || '';
  template.installationState = state.state || 'NOT_INSTALLED';
  template.initialInstalled = state.installed ? 'true' : 'false';
  SpreadsheetApp.getUi().showModalDialog(template.evaluate().setWidth(920).setHeight(760), CONFIG.APP_NAME + ' — instalação');
}

function showDeploymentGuide() {
  var state = InstallerService.getState();
  if (!state.installed) {
    SpreadsheetApp.getUi().alert('Instalação pendente', 'Conclua a instalação antes de publicar o Aplicativo da Web.', SpreadsheetApp.getUi().ButtonSet.OK);
    return;
  }
  var template = HtmlService.createTemplateFromFile('InstallerUi');
  template.initialMode = 'GUIDE';
  template.ownerEmail = state.ownerEmail || 'Não identificado';
  template.buildVersion = state.version || CONFIG.BUILD_VERSION || '';
  template.schemaVersion = state.schemaVersion || (CONFIG.INSTALLATION || {}).SCHEMA_VERSION || '';
  template.installationState = state.state || 'READY';
  template.initialInstalled = 'true';
  SpreadsheetApp.getUi().showModalDialog(template.evaluate().setWidth(920).setHeight(760), CONFIG.APP_NAME + ' — implantação');
}

function getInstallerBootstrap() {
  return {
    state: InstallerService.getState(),
    guide: InstallerService.deploymentGuide()
  };
}

function getInstallerState() {
  return InstallerService.getState();
}

function beginTopPlusInstallation(payload) {
  return InstallerService.beginInstallation(payload || {});
}

function runTopPlusInstallationStep(runId) {
  return InstallerService.runInstallationStep(runId);
}

function verifyTopPlusInstallation() {
  return InstallerService.verifyInstallation();
}

function getTopPlusDeploymentGuide() {
  return InstallerService.deploymentGuide();
}
