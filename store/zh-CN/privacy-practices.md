# Chrome Web Store 隐私权表单

以下内容与 LingoFlow 当前代码、商店说明和隐私政策一致，可直接粘贴到 Chrome Web Store 开发者信息中心。

政策核对日期：2026-12-14。中英文商店说明已在“单一用途”之后加入“数据处理醒目说明”，覆盖当前页可读文本、直连翻译服务请求、本机设置与 API Key、以及本机译文缓存。

## 单一用途说明

LingoFlow 的单一用途是在用户明确触发后，为当前活动标签页中的可读网页文本提供行内双语对照、纯译文阅读以及悬停/划词句段翻译（`Alt+Shift+L`）。扩展仅在用户主动操作时提取正文段落，直接通过用户选择的翻译服务（内置免费翻译、Microsoft Translator、OpenAI 或自定义接口）获取译文并渲染到页面中，同时提供显示模式切换、本机译文缓存、按域名排除和动态内容适配等直接相关功能。LingoFlow 不读取浏览历史，不在后台抓取未翻译页面，也不提供与网页翻译无关的功能。

## 需请求 activeTab 的理由

activeTab 仅在用户明确点击 LingoFlow 工具栏按钮或按下 `Alt+Shift+L` 快捷键时，临时授权访问当时的活动标签页。LingoFlow 使用该临时访问读取当前页可读正文与光标所指句段，并将译文行内渲染到该页面；不会持续访问其他标签页，不会在后台收集浏览记录，用户离开或关闭该页面后临时访问即失效。

## 需请求 scripting 的理由

scripting 用于在用户通过工具栏按钮或快捷键明确发起翻译后，按需向当前活动标签页注入内容脚本（`lingoflow-content.js`）以提取可读文本并渲染行内译文、悬浮模式切换栏及悬停句段译文。脚本不修改表单输入值，不收集密码或敏感字段，也不在未经用户触发的情况下在后台运行。

## 需请求 storage 的理由

storage 用于在用户设备上的 `chrome.storage.local` 中保存语言偏好、默认显示模式、排除域名列表及用户自行配置的翻译引擎参数（含用户可选填写的 API Key）。LingoFlow 不会将这些数据上传给开发者或第三方，也不用于追踪或同步；用户可随时在设置页修改、重置或通过卸载扩展清除全部本地数据。译文缓存保存在本机 IndexedDB 中，可随时一键清空。

## 需请求内置翻译主机权限的理由

清单中的 `https://translate.googleapis.com/*`、`https://api.cognitive.microsofttranslator.com/*` 和 `https://api.openai.com/*` 仅用于在后台服务工作线程中，将用户主动触发翻译的网页文本片段直接发送给用户选择的对应翻译服务接口，避免经过任何开发者中转服务器。扩展不会在用户未触发翻译时主动向上述接口发送请求。

## 可选网站主机权限说明

可选的 `http://*/*` 和 `https://*/*` 主机权限仅用于用户在设置页配置自定义翻译接口（例如自托管代理或第三方 OpenAI 兼容服务）时，在运行时仅向该自定义接口的特定来源申请访问权限。扩展不会预先获取所有网站权限，也不会在后台抓取网页。

## 远程代码

选择：**否，我没有使用远程代码。**

说明：LingoFlow 的全部 JavaScript、Vue 界面、DOM 提取器、渲染器与翻译适配器均随扩展包本地打包。从翻译接口返回的文本仅作为纯文本字符串（`textContent`）渲染，不会作为 HTML 或代码执行，也不会从 CDN 加载远程脚本、WASM 或使用 `eval`。

## 用户数据披露

建议勾选：

- **网站内容**：仅在用户主动触发翻译时，提取当前活动标签页中的可读文本片段并发送至用户选择的翻译服务，以及在本机缓存译文。

不要勾选：个人身份信息、健康信息、财务和付款信息、身份验证信息、个人通讯、位置、网络历史记录、用户活动。

上述网站内容仅为提供用户主动发起的网页翻译功能而处理，直接发送至用户选定的翻译服务，不发送给开发者，不出售，不用于广告、信用评估或任何与单一用途无关的目的。

## 数据使用认证

以下各项均应确认：

- 不向第三方出售用户数据。
- 不将用户数据用于或转移至与 LingoFlow 单一用途无关的目的。
- 不将用户数据用于或转移至信用评估或贷款目的。
- 对浏览器 API 所获信息的使用遵守 Chrome Web Store 用户数据政策及 Limited Use 要求。

## 隐私权政策网址

`https://github.com/hengistchan/lingo-flow/blob/main/PRIVACY.md`

提交前应确认该网址无需登录即可公开访问，并且对应已发布版本的实际行为。

## 官方参考

- [Chrome Web Store 隐私权字段](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy/)
- [Chrome Web Store 开发者计划政策](https://developer.chrome.com/docs/webstore/program-policies/policies)
- [activeTab 权限](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
- [声明权限](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)
- [用户数据常见问题](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq/)
