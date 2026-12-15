# InferHearth 官网

静态官网，位于 `website/`，与桌面应用分开构建。无需 Node 依赖，直接部署即可。

## 本地预览

任选一种：

```powershell
# 方式一：Node（推荐，npx 会临时下载 serve）
npx serve website

# 方式二：Python
python -m http.server 4321 --directory website
```

然后打开 `http://localhost:3000` 或 `http://localhost:4321`。

## 上线前要改的地方

1. **GitHub 仓库地址**：编辑 `main.js` 顶部的 `REPO` 常量，改成你的实际仓库地址：

   ```js
   const REPO = "https://github.com/SkyeYu785/InferHearth";
   ```

   各页面里也有用于 SEO / 分享的 `canonical`、`hreflang`、`og:url` 和 `og:image` 地址，建议一并替换。

2. **下载链接**：所有 `data-download` 链接会自动指向 `${REPO}/releases/latest`。请确保 GitHub Releases 里已经有 Windows 安装包，且文件名类似：

   ```text
   InferHearth_1.1.0_x64-setup.exe
   ```

3. **版本 / 大小 / 校验和**：发版时同步更新 `download.html` / `download.zh.html`（平台卡片版本、校验命令里的文件名）以及 `index.html` / `zh.html`（快速开始里的安装包文件名）；安装包大小在下载页的平台卡片中维护。SHA-256 建议只在 GitHub Release 页面维护，官网指向该页面即可，避免两处不一致。

   官网链接默认指向 `main` 分支；如果默认分支变化，请同步修改页脚中的 `tree/main/...` 和 `blob/main/...` 链接。

4. **OG 分享图**：当前使用 `assets/og.png`（1200×630 PNG），已同步配置 `og:image:type`、`og:image:width`、`og:image:height` 和 `alt`。更换图片时请保持 1200×630 尺寸，并同步检查各页面的 `og:image` / `twitter:image`。

5. **域名**：如果使用 `inferhearth.com`，在 GitHub Pages 设置里绑定自定义域名，并在仓库根目录或 `website/` 下添加 `CNAME` 文件（内容为域名）。

## GitHub Pages 部署

仓库已包含 `.github/workflows/deploy-website.yml`，推送 `website/` 的改动即可自动部署。

首次使用需要在 GitHub 仓库中设置：

1. **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
2. 推送到 `main`，或手动运行 **Deploy website** workflow。
3. 部署完成后，站点地址会显示在 Actions 的 `github-pages` 环境里。

## 目录结构

```text
website/
  index.html          英文首页
  zh.html             中文首页
  download.html       下载页（英文）
  download.zh.html    下载页（中文）
  styles.css          全站样式
  main.js             导航、OS 检测、下载链接、滚动动画
  robots.txt          搜索引擎抓取规则
  sitemap.xml         站点地图
  assets/
    logo.svg          品牌 Logo / favicon
    og.png            社交分享图（1200×630）
    og-card.html      社交分享图的源文件（改版后用浏览器重新截图）
    screenshots/      应用真实截图（首页预览使用）
  README.md
```

首页和下载页都提供中英文版本，导航中可互相切换。

## 设计说明

- 深色底 + 暖琥珀色，呼应“炉边”的品牌意象。
- 首页包含 Hero、Why local、Features、界面预览、Quick start、GPU 支持、FAQ、CTA。
- 下载页包含平台卡片、校验说明、系统要求、GPU 支持、源码构建说明和安装 FAQ。
- 「界面预览」使用 `assets/screenshots/` 下的真实应用截图，按 2 列网格展示，点击可查看原图。
- 社交分享图 `assets/og.png` 由 `assets/og-card.html` 渲染而来：改 Logo 或文案后，用 1200×630 视口、2 倍像素密度截图，再把 2400×1260 缩到 1200×630。
- 首页 GPU 支持为精简摘要，完整兼容性矩阵维护在 `docs/gpu-compatibility.md` 和下载页。
- 移动端适配、键盘焦点、`prefers-reduced-motion` 均已处理。

## 后续可加

- 版本更新日志页（从 GitHub Releases API 自动生成）。
- 隐私友好的访问统计（Plausible / Umami）。
