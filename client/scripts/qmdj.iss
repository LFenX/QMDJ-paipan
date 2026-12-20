#ifndef AppVersion
  #error AppVersion is required
#endif
#define ProductName "奇门遁甲排盘"

[Setup]
#ifdef TestRoot
#ifndef TestTag
#error TestTag is required for an isolated setup
#endif
AppId=QMDJ-paipan-test-{#TestTag}
AppMutex=Local\LFenX.QMDJ.Test-{#TestTag}
SetupMutex=Local\LFenX.QMDJ.EngineTest-{#TestTag}
DefaultDirName={#TestRoot}\Programs\QMDJ-paipan
OutputDir={#TestRoot}
OutputBaseFilename=engine-test
CreateUninstallRegKey=no
#else
AppId=LFenX.QMDJ.Paipan
DefaultDirName={localappdata}\Programs\QMDJ-paipan
OutputDir=..\build
OutputBaseFilename=engine
AppMutex=Local\LFenX.QMDJ.Paipan
SetupMutex=Local\LFenX.QMDJ.Setup
#endif
AppName={#ProductName}
AppVersion={#AppVersion}
AppPublisher=LFenX
AppPublisherURL=https://github.com/LFenX/QMDJ-paipan
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
WizardImageFile=..\build\wizard.bmp
WizardSmallImageFile=..\build\mark.bmp
SetupIconFile=..\..\assets\qmdj.ico
UninstallDisplayIcon={app}\qmdj.ico
DisableWelcomePage=no
DisableDirPage=yes
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
CloseApplications=no
RestartApplications=no
AlwaysRestart=no

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Messages]
#ifdef TestRoot
SetupWindowTitle=安装测试 - {#TestTag}
#else
SetupWindowTitle=安装 - {#ProductName}
#endif
WelcomeLabel2=即将为当前用户安装 [name/ver]。安装完成后，可以从开始菜单打开程序。%n%n首次使用需要登录。安装和卸载都会保留已有的登录状态和窗口设置。
ConfirmUninstall=确定要卸载 %1 吗？%n%n程序和开始菜单快捷方式将被移除，登录状态和窗口设置会保留。

[Files]
#ifdef TestRoot
Source: "{#TestRoot}\input\qmdj.exe"; DestDir: "{app}"; Flags: ignoreversion; BeforeInstall: MarkStage('program')
; 复制主程序后触发引擎真实的文件复制失败和回滚，避免填满测试机磁盘。
Source: "{#TestRoot}\missing.fixture"; DestDir: "{app}"; Flags: external ignoreversion; ExternalSize: 1; Check: SimulateFull; BeforeInstall: MarkStage('full')
#else
Source: "..\build\qmdj.exe"; DestDir: "{app}"; Flags: ignoreversion; BeforeInstall: MarkStage('program')
#endif
Source: "..\..\assets\qmdj.ico"; DestDir: "{app}"; Flags: ignoreversion; BeforeInstall: MarkStage('icon')

[Icons]
#ifdef TestRoot
Name: "{#TestRoot}\Menu\{#ProductName}"; Filename: "{app}\qmdj.exe"; IconFilename: "{app}\qmdj.ico"; BeforeInstall: MarkStage('shortcut')
#else
Name: "{userprograms}\{#ProductName}"; Filename: "{app}\qmdj.exe"; IconFilename: "{app}\qmdj.ico"; BeforeInstall: MarkStage('shortcut')
#endif

[Code]
#ifdef TestRoot
function SimulateFull: Boolean;
begin
  Result := GetEnv('QMDJ_TEST_DISK_FULL') = '1';
end;
#endif

procedure MarkStage(Name: String);
begin
  Log('qmdj-stage: ' + Name);
#ifdef TestRoot
  if Name = 'full' then Log('Error 112:');
#endif
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  MarkStage('check');
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then MarkStage('finish');
end;
