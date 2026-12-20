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


{ 卸载时已没有安装器进程。只读取 Windows Go 程序 .data 起始的内联 buildinfo，
  不执行目录中的程序，也不凭通配符删除文件。 }
function ReadWordAt(const Data: AnsiString; P: Integer): Integer;
begin
  Result := Ord(Data[P]) + Ord(Data[P+1]) * 256;
end;

function IsBackupProgram(const FileName: String): Boolean;
var
  Data: AnsiString;
  P, I, Sections, At, N: Integer;
  Main: String;
begin
  Result := False;
  if not LoadStringFromFile(FileName, Data) then Exit;
  N := Length(Data);
  if (N < 512) or (Copy(Data, 1, 2) <> 'MZ') then Exit;
  P := ReadWordAt(Data, 61) + 1;
  if (P + 24 > N) or (Copy(Data, P, 4) <> 'PE'#0#0) then Exit;
  Sections := ReadWordAt(Data, P+6);
  P := P + 24 + ReadWordAt(Data, P+20);
  for I := 1 to Sections do begin
    if P + 40 > N then Exit;
    if Copy(Data, P, 6) = '.data'#0 then begin
      if ReadWordAt(Data, P+22) >= 1024 then Exit;
      At := ReadWordAt(Data, P+20) + ReadWordAt(Data, P+22) * 65536 + 1;
      if (At < 1) or (At > N - 256) then Exit;
      if (Ord(Data[At]) <> 255) or (Copy(Data, At+1, 15) <> ' Go buildinf:'#8#2) then Exit;
      { 版本号后面是变长模块长度、16 字节固定前缀和主包路径。 }
      At := At + 32;
      if Ord(Data[At]) >= 128 then Exit;
      At := At + 1 + Ord(Data[At]);
      for P := 0 to 4 do begin
        At := At + 1;
        if Ord(Data[At-1]) < 128 then Break;
      end;
      Main := 'path'#9'github.com/LFenX/QMDJ-paipan/client/cmd/qmdj'#10;
      Result := Copy(Data, At+16, Length(Main)) = Main;
      Exit;
    end;
    P := P + 40;
  end;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Item: TFindRec;
  Folder: String;
  I: Integer;
  Valid: Boolean;
begin
  if Step <> usUninstall then Exit;
  Folder := AddBackslash(ExpandConstant('{app}'));
  if FindFirst(Folder + '.qmdj-????????.bak', Item) then begin
    try
      repeat
        { 跳过目录、重解析点和大小异常的文件。 }
        Valid := (Length(Item.Name) = 18) and (Copy(Item.Name, 1, 6) = '.qmdj-') and
          (Copy(Item.Name, 15, 4) = '.bak') and ((Item.Attributes and $410) = 0) and
          (Item.SizeHigh = 0) and (Item.SizeLow <= 67108864);
        if Valid then begin
          for I := 7 to 14 do
            if Pos(Item.Name[I], 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567') = 0 then Valid := False;
          if Valid and IsBackupProgram(Folder + Item.Name) then DeleteFile(Folder + Item.Name);
        end;
      until not FindNext(Item);
    finally
      FindClose(Item);
    end;
  end;
end;
