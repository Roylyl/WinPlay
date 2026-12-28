<p align="center"><img src="resources/icons/winplay-256.png" width="104" alt="WinPlay应用图标"></p>

<h1 align="center">WinPlay</h1>

<p align="center">用USB数据线或无线网络，把iPhone的CarPlay画面和声音接到Windows电脑上。</p>

<p align="center">
  <a href="package.json"><img src="https://img.shields.io/badge/source-1.3.3-2563eb?style=flat-square" alt="源码版本1.3.3"></a>
  <a href="https://github.com/Roylyl/WinPlay/releases/latest"><img src="https://img.shields.io/github/v/release/Roylyl/WinPlay?style=flat-square&amp;label=release&amp;color=2563eb" alt="GitHub最新正式发行版"></a>
  <a href="#使用条件"><img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-555555?style=flat-square" alt="Windows10/11x64"></a>
  <a href="#有线连接"><img src="https://img.shields.io/badge/CarPlay-USB%20NCM-2563eb?style=flat-square" alt="有线CarPlay通过专用USB NCM连接"></a>
  <a href="#无线连接"><img src="https://img.shields.io/badge/CarPlay-wireless-2563eb?style=flat-square" alt="无线CarPlay"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-2563eb?style=flat-square" alt="GPL-3.0-or-later许可证"></a>
  <a href="https://github.com/Roylyl/WinPlay/releases/latest"><img src="https://img.shields.io/badge/download-x64%20EXE-2563eb?style=flat-square" alt="Windows安装包发行页"></a>
</p>

<p align="center">
  <a href="#界面与语言"><img src="https://img.shields.io/badge/languages-%E7%AE%80%E4%BD%93%20%2F%20%E7%B9%81%E9%AB%94%20%2F%20English-555555?style=flat-square" alt="简体中文、繁體中文和English"></a>
  <a href="#界面与语言"><img src="https://img.shields.io/badge/UI-WinUI%203-2563eb?style=flat-square" alt="WinUI3原生窗口"></a>
  <a href="#从源码构建"><img src="https://img.shields.io/badge/core-Electron%2042-555555?style=flat-square" alt="Electron42后台接收与音频"></a>
  <a href="#使用条件"><img src="https://img.shields.io/badge/video-WebView2-555555?style=flat-square" alt="画面显示需要WebView2运行时"></a>
</p>

<p align="center">
  <a href="https://github.com/Roylyl/WinPlay/releases"><img src="https://img.shields.io/github/downloads/Roylyl/WinPlay/total?style=flat-square&amp;label=downloads&amp;color=2563eb" alt="发行附件累计下载量"></a>
  <a href="https://github.com/Roylyl/WinPlay/stargazers"><img src="https://img.shields.io/github/stars/Roylyl/WinPlay?style=flat-square&amp;label=stars&amp;color=2563eb" alt="GitHub星标数"></a>
  <a href="https://github.com/Roylyl/WinPlay/forks"><img src="https://img.shields.io/github/forks/Roylyl/WinPlay?style=flat-square&amp;label=forks&amp;color=555555" alt="GitHub派生仓库数"></a>
  <a href="https://github.com/Roylyl/WinPlay/issues"><img src="https://img.shields.io/github/issues/Roylyl/WinPlay?style=flat-square&amp;label=issues&amp;color=555555" alt="待解决的问题"></a>
  <a href="https://github.com/Roylyl/WinPlay/pulls"><img src="https://img.shields.io/github/issues-pr/Roylyl/WinPlay?style=flat-square&amp;label=pull%20requests&amp;color=555555" alt="待处理的拉取请求"></a>
  <a href="https://github.com/Roylyl/WinPlay/commits"><img src="https://img.shields.io/github/last-commit/Roylyl/WinPlay?style=flat-square&amp;label=last%20commit&amp;color=555555" alt="最近提交时间"></a>
</p>

<p align="center">
  <a href="https://github.com/Roylyl/WinPlay/releases/latest">下载Windows安装包</a> ·
  <a href="#快速入门">快速入门</a> ·
  <a href="docs/RELEASE-1.3.3.md">1.3.3版本说明</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="https://github.com/Roylyl/WinPlay/issues">反馈问题</a>
</p>

WinPlay接续[MacPlay](https://github.com/Roylyl/MacPlay)，让你在Windows的独立窗口中使用iPhone上的地图、音乐和其他支持CarPlay的应用。你可以用鼠标或触控板操作画面，用滚轮模拟车机旋钮，也可以在Windows媒体控件里切歌。

[有线连接](#有线连接) · [无线连接](#无线连接) · [显示与窗口](#显示与窗口) · [模拟](#模拟) · [音频与媒体](#音频与媒体控件) · [其他平台](#其他平台) · [源码构建](#从源码构建) · [捐赠](#捐赠)

## 快速入门

### 使用条件

WinPlay适用于Windows10版本2004（内部版本19041）及以上的x64系统。有线CarPlay需要Windows11。显示画面需要Microsoft Edge WebView2 Runtime。

| 使用场景 | 在WinPlay中选择 | 需要准备 |
| --- | --- | --- |
| 一根数据线连接iPhone | [有线CarPlay](#有线连接) | Windows11x64、Apple设备应用或兼容驱动、支持数据传输的USB线 |
| 电脑开热点给iPhone | [无线CarPlay→本机移动热点](#无线连接) | 蓝牙、支持Windows移动热点的Wi-Fi网卡 |
| 电脑和iPhone共用路由器 | [无线CarPlay→现有局域网](#无线连接) | 蓝牙、允许设备互访的局域网。电脑可用Wi-Fi或网线，iPhone连接Wi-Fi |

### 安装与升级

1. 从[GitHub发行页](https://github.com/Roylyl/WinPlay/releases/latest)下载并运行x64离线安装包。1.3.3的文件名为`WinPlay-1.3.3-Setup-x64.exe`。升级时先从系统托盘退出旧版，已有设置、认证文件和配对记录会保留。
2. 安装包已包含.NET8和Windows App SDK运行组件。若电脑缺少WebView2，请安装[WebView2运行时](https://developer.microsoft.com/microsoft-edge/webview2/#download)后再打开WinPlay。
3. 在“关于→日志→认证文件”查看状态。已就绪即可连接。需要导入时，一次选中匹配且有权使用的`identity.pk8`和`certificate.p7b`，本机导入的文件优先使用。

### 有线连接

1. 在“连接”页选择“有线CarPlay”，用USB数据线接入iPhone并解锁。首次连接时按手机提示信任这台电脑。
2. “USB接入时自动启动CarPlay”默认开启。若未自动启动，点击“刷新USB设备”，选中iPhone后点击“启动接收”。Windows首次准备USB网卡时可能需要管理员确认。
3. 如果iPhone提示是否允许使用CarPlay，请选择允许。收到首帧后，主窗口和侧栏会显示“CarPlay已连接”，画面解码后自动打开独立窗口。

“USB设备”默认使用“自动（上次连接的iPhone）”。接入多台时，优先选择上次成功显示画面的设备。没有匹配记录时，可按名称和标识末尾5位手动选择。

有线模式使用专用USB NCM网卡传输画面、声音和控制数据，无需蓝牙配对或填写Wi-Fi信息。WinPlay不会主动请求iPhone个人热点，电脑的上网线路仍由Windows管理。

### 无线连接

1. 在Windows蓝牙设置中与iPhone配对。打开“无线CarPlay”，刷新列表并选择iPhone。
2. 在“无线网络”中选择下表对应的模式。网卡保留“自动选择（推荐）”即可。
3. 配置完成后点击“启动接收”，按iPhone提示允许使用CarPlay。出现“CarPlay已连接”后即可操作画面。

| 电脑的联网方式 | 无线模式 | 操作 |
| --- | --- | --- |
| 电脑提供热点 | 本机移动热点 | 在Windows设置中打开移动热点，点击“读取当前网络和密码”。读取的是电脑的热点设置，信道0表示自动 |
| 电脑通过Wi-Fi连接路由器 | 现有局域网 | 让iPhone加入同一Wi-Fi，点击“读取当前网络和密码”，核对名称和信道。若密码未能读取，请手动填写 |
| 电脑通过网线连接路由器 | 现有局域网 | 手动填写iPhone所用Wi-Fi的名称、密码和实际信道。启动接收后，在iPhone上加入该Wi-Fi，已经连上时保持连接即可 |

两种无线模式分别保存配置。Wi-Fi共享密码需为8至63位。访客网络隔离、企业认证或网页登录可能阻止连接。需要指定网卡时，展开“手动选择网卡（高级）”。

“无线连接被动断开时自动重连”默认关闭。开启后，已建立的连接意外中断时，WinPlay会依次等待5、10、20、30、60秒重试，之后每60秒重试一次。主动停止接收、确认断开或退出程序会取消重试。

## 主要功能

### 界面与语言

主窗口和CarPlay窗口均采用WinUI3。主窗口侧栏提供连接、显示、音频、模拟、关于和捐赠六个页面。左下角显示连接指示灯和状态，版本号在“关于”页查看。

在“连接→应用”中可选择简体中文、繁體中文或English，设置浅色、深色或跟随Windows。CarPlay画面的外观由iPhone控制。使用鼠标时，点击开关本身才会切换设置。

### 显示与窗口

首次启动默认请求1280×720、最高60fps。可以单独调整电脑上的窗口大小，向iPhone请求的分辨率保持不变。修改显示器、分辨率或帧率后，点击“应用并重新连接”。

| 显示模式 | 窗口行为 |
| --- | --- |
| 普通窗口（默认） | 根据屏幕可用空间居中显示。拖动标题栏移动窗口，拖动边框等比例缩放 |
| 严格按屏幕物理像素显示 | 画面固定为请求的物理像素尺寸。只有成功读取所选显示器的物理尺寸后才可开启 |
| 屏幕原生像素 | 使用所选显示器的原生分辨率，全屏显示 |

- 分辨率可选1280×720、1920×1080、2560×1440、屏幕原生像素或自定义。“请求像素”会随选择更新。
- 最高帧率可选30/60/90/120fps。高帧率启动失败时按120→90→60fps回退。实际帧率受iPhone和画面内容影响，可在“显示→流畅度→接收统计”查看收到的视频帧率与解码帧率。
- 两个窗口点“－”都可最小化到任务栏。CarPlay窗口按Esc也可最小化，连接继续保持。点击“显示画面”可重新打开画面。
- 关闭CarPlay窗口时会询问是否断开。关闭主窗口时可选择退出程序或留在系统托盘。

### 模拟

在“模拟”页点击“触发Siri”可发送一次语音按键。使用旋钮时，沿圆周拖动可连续旋转，圈数不限。也可选中旋钮后按方向键，或使用旁边的单步按钮。按住“旋钮按压”可持续按下选择键，点击“回退”返回上一层。转动时旋钮外圈亮起，停手后自动熄灭。

鼠标映射只在CarPlay窗口获得焦点且指针位于画面内时生效。主窗口中的滚轮仍用于滚动页面。

| 操作 | CarPlay画面中的行为 |
| --- | --- |
| 左键点击或拖动 | 模拟触摸点击或拖动 |
| 滚轮或左右倾斜滚轮 | “鼠标滚轮代替旋钮”默认开启。下滚或右滚为顺时针，上滚或左滚为逆时针。关闭后恢复模拟触摸滑动 |
| 按下或松开中键 | 按下或释放旋钮选择键，与滚轮开关无关 |
| 点击右键 | 返回上一层。“鼠标右键返回”默认开启，可单独关闭 |

“上下方向反转”和“左右方向反转”默认关闭，可分别调整滚轮映射方向。右键开关不影响“模拟”页的“回退”按钮。

CarPlay事件通道就绪后，激活对应窗口即可发送操作。按住旋钮时切换窗口、离开模拟页或最小化，会自动释放选择键。断线前未完成的操作不会在重连后补发。

### 音频与媒体控件

- 在“音频”页可分别调节媒体和通话音量，查看实际协商的音乐传输格式。音量与播放开关即时生效，切换输入或输出设备后需点击“应用并重新连接”。
- 有线和无线模式均支持麦克风。允许Windows麦克风访问后，WinPlay按iPhone请求开启采集，语音会话或连接结束时停止。有线模式通过专用USB NCM通道传输麦克风音频。
- 在“正在播放”或Windows系统媒体控件中可查看曲名、歌手、封面和进度，控制播放、暂停和切歌。拖动进度条需要播放器支持。
- 音乐应用通过歌名或专辑字段发送的歌词会照常同步。重复封面会被过滤，同一首歌的封面最多每5秒更新一次，切歌后的首张新封面立即显示。

## 常见问题

| 遇到的情况 | 建议操作 |
| --- | --- |
| USB列表里没有iPhone | 确认数据线支持传输，解锁手机并检查Apple设备应用能否识别，再点击“刷新USB设备” |
| 无线连接一直等待 | 核对蓝牙配对、Wi-Fi名称和信道。确认两端能够互访，再检查网卡选择及Windows防火墙设置 |
| 已连接但看不到画面 | 点击“显示画面”，确认所选显示器和WebView2运行时可用，再查看“显示→流畅度→接收统计” |
| 无法开启严格物理像素 | 在“显示位置”旁刷新显示器列表。读取失败时仍可使用普通窗口 |
| 模拟按钮变灰 | 等待连接就绪并激活当前窗口。画面中的旋钮和返回操作还需等待视频显示完成 |
| Siri没有收到声音 | 检查iPhone上的Siri设置、Windows麦克风权限及“音频”页的输入设备 |

### 更新与反馈

“关于→软件更新”默认在每次启动后检查更新，运行期间每两小时检查一次。更新按正式发行版的数字版本号比较，支持`V1.3.3`格式的标签，也可手动检查。

在“关于→日志”展开“最近日志”，可查看连接阶段、USB网卡准备、首帧耗时、音视频统计和断开原因。仍无法解决时，点击“导出日志”，在[GitHub Issues](https://github.com/Roylyl/WinPlay/issues)注明WinPlay版本、连接方式、问题出现时间和复现步骤。遇到音频问题时，请附上输入或输出设备类型。

设置、导入的认证文件和配对记录保存在`%APPDATA%\WinPlay\data`，卸载默认保留。分享诊断文件前请检查其中的个人信息，切勿上传整个数据目录、私钥或配对记录。

## 其他平台

| 项目 | 适用平台与用途 |
| --- | --- |
| [MacPlay](https://github.com/Roylyl/MacPlay) | macOS上的CarPlay接收端，支持USB直连和共用局域网无线连接 |
| [AndroidPlay](https://github.com/Roylyl/AndroidPlay) | Android上的无线CarPlay接收端，使用系统热点配合蓝牙连接 |
| [LinuxPlay](https://github.com/Roylyl/LinuxPlay) | Linux桌面上的无线CarPlay接收端，支持本机热点和现有局域网 |

## 从源码构建

[WinUI3桌面应用](native/WinUI)负责主窗口和CarPlay窗口，视频由WebView2显示。Electron42在后台协调接收和音频处理，接收引擎使用独立的Node.js运行时。

在Windows上准备Node.js24、npm、.NET8 SDK、Visual Studio Build Tools（含MSVC x64和Windows SDK），并保留系统自带的.NET Framework C#编译器。首次构建需下载Node.js运行时并从NuGet还原依赖。

在项目根目录打开PowerShell，依次安装依赖、下载运行时、编译并启动。

~~~powershell
npm ci
.\scripts\fetch-runtime.ps1
npm run build
npm start
~~~

### 打包离线安装程序

运行`npm run dist`会构建x64安装包并写入`dist`。成功后，[导出脚本](scripts/export-installer.ps1)会将EXE复制到桌面，并调用官方卸载程序移除本机已安装的WinPlay，保留用户数据。仅在本机调试时，使用上面的构建与启动命令即可。

[`.gitignore`](.gitignore)只控制Git忽略哪些文件。[打包配置](package.json)会单独复制`resources/authentication`中的内容。制作安装包前，请确认该目录只包含有权随包分发的文件。认证材料的授权说明见[NOTICE](NOTICE)。

## 来源与许可

WinPlay沿用GPL-3.0-or-later，详见[LICENSE](LICENSE)、[NOTICE](NOTICE)与[第三方声明](vendor/THIRD-PARTY-NOTICES.txt)。

无线引导参考[AndroidPlay](https://github.com/Roylyl/AndroidPlay)，局域网方案与网络协议复用[MacPlay](https://github.com/Roylyl/MacPlay)。项目保留[LIVI](https://github.com/f-io/LIVI)、LasseHeitgres及贡献者和[DiPlay](https://github.com/shihabal3amri/DiPlay)的来源声明。

Windows有线连接参考[WinXPlay](https://github.com/Peterinor/WinXPlay)的Apple兼容接口和CDC分组，以及[RustCarPlay](https://github.com/Ezreal-byte/RustCarPlay)的USB配置与会话启动顺序。

WinPlay是独立衍生项目，不代表Apple或上游作者，不声称获得MFi认证。第三方组件、认证证书、私钥和商标继续适用各自权利条件。分发修改版时应保留声明，并提供适用许可要求的对应源码与构建资料。

## 捐赠

如果WinPlay对你有帮助，欢迎支持项目的持续维护。应用侧栏的“捐赠”页也提供以下方式，收款码可点击放大。

<table>
  <tr>
    <th>微信支付</th>
    <th>支付宝</th>
    <th>AlipayHK</th>
  </tr>
  <tr>
    <td align="center"><a href="src/ui/donation/wechat.jpg"><img src="src/ui/donation/wechat.jpg" width="200" alt="微信支付收款码"></a></td>
    <td align="center"><a href="src/ui/donation/alipay.jpg"><img src="src/ui/donation/alipay.jpg" width="200" alt="支付宝收款码"></a></td>
    <td align="center"><a href="src/ui/donation/alipayhk.jpg"><img src="src/ui/donation/alipayhk.jpg" width="200" alt="AlipayHK收款码"></a></td>
  </tr>
</table>

<a href="https://paypal.me/RoyRoylyl"><img src="https://img.shields.io/badge/PayPal-RoyRoylyl-0070ba?style=flat-square" alt="通过PayPal捐赠"></a>
