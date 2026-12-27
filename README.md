# Sport Vision 在线版

网球、羽毛球视频动作分析。全部计算在浏览器里完成，视频不上传，不需要服务器。

## 部署到 GitHub Pages

1. 在 GitHub 新建一个 **Public** 仓库，例如 `sport-vision-online`。
2. 解压后，把文件夹**里面**的全部内容上传到仓库根目录（`index.html` 要在最外层）。
3. 打开仓库的 Settings → Pages，Source 选 `Deploy from a branch`，分支选 `main`，目录选 `/ (root)`，保存。
4. 等一两分钟，访问 `https://你的用户名.github.io/sport-vision-online/`。

本地试用：在本目录运行 `python3 -m http.server 8000`，打开 http://localhost:8000 。直接双击 index.html 无法加载模型。

## 能做什么

- 框选并跟踪一名球员，画出骨骼
- 识别正手、反手、过顶球，给出时间、侧身、屈膝和上身倾斜角度
- 逐拍跳转、慢放、修正误报、导出 CSV

## 局限

- 不追踪球，没有落点和出界判断
- 过顶球不再细分发球、扣杀、高远、吊球；只看姿态分不可靠
- 击球识别只用一段 40 秒的网球视频校准过：9 拍全部识别，另有 1 次误报。羽毛球没有实测
- 羽毛球网前小球、推挡等转体很小的动作容易漏掉
- 识别算法在 `js/stroke-analyzer.js`，阈值都在 `detect()` 里

## 与原项目的区别

原项目用 Python 后端逐帧分析，无法放在 GitHub Pages。这里移植到浏览器，增加球员框选，并重写了击球识别。

## 许可证

MIT，保留原作者版权。第三方组件见 NOTICE。
