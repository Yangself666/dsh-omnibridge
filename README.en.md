# OmniBridge for DeepSeek Harness

[中文说明](README.md) · [Download v0.5.2 ZIP](https://github.com/Yangself666/dsh-omnibridge/releases/download/v0.5.2/dsh-omnibridge-0.5.2.zip) · [Latest release](https://github.com/Yangself666/dsh-omnibridge/releases/latest) · [MIT](LICENSE)

Ask follow-up questions about an MP4 without changing your chat model. On Windows, use a frame from the same video as a reference for image generation.

## Install on Windows

1. Download the ZIP above or open the [latest release](https://github.com/Yangself666/dsh-omnibridge/releases/latest) and select `dsh-omnibridge-<version>.zip` under **Assets**. Use **Extract All** and keep the extracted folder in a permanent location such as `D:\Plugins\dsh-omnibridge`.
2. Open the folder until you can see both `package.json` and `cordis.patch.yml`. Select this directory when adding a local package in the Harness plugin manager. If you have the older `video-vision` plugin, disable it first to avoid duplicate tool names.
3. Enable **OmniBridge**. If the tools do not appear, fully quit Harness and reopen it. No compilation or npm install is required. The development environment was DeepSeek Harness Desktop 0.3.0-rc.1 on Windows.

## Configure a provider

1. In **Settings → Models**, enable a provider and save your API key in its credential settings. For mainland China Alibaba Cloud Token Plan Individual, choose `qwen-token-plan-individual-cn`. Video Q&A with other providers does not require Alibaba Cloud.
2. Choose a chat model that supports tool calls in standard mode. Start a new chat and send `视频模型列表` by itself. You should see provider and model names.
3. Send `选择视频模型` to select a video model for this session or let the plugin follow your chat model. For a compatible gateway, send `配置视频模型` and choose the protocol documented by your provider.

## Try a video

Start with a local MP4 longer than three seconds and smaller than 7 MiB. This avoids the need for FFmpeg. Send each message separately.

1. Use @ to select a video of a dog and ask “What animal is on the left?” Review the file and destination before approving. The reply should identify the video model.
2. In the same chat, ask “What does it do at three seconds?” The plugin can reuse the video reference. Another model call may incur charges.
3. Optionally ask “Make a portrait of the dog on the left using the frame at three seconds. Keep the scarf and use a light blue background.” Review the timestamp, crop, prompt and model. Save the result before the link expires. This step needs a local MP4, mainland China Token Plan, Windows PowerShell, WPF and a compatible decoder.

If the attachment is missed, replace the quoted path in this example with your own.

```text
视频 "D:\Videos\demo.mp4" Summarize the scene in chronological order.
```

## Commands

Ask the agent to use `video_vision` for video questions and `token_plan_media` for generation. For exact controls, send one command on its own. The menus and control commands currently use Chinese.

| Command | Meaning |
| --- | --- |
| 视频模型列表 | List detected video models |
| 选择视频模型 | Pin a video model for this session |
| 配置视频模型 | Select a configured model and protocol manually |
| 跟随当前模型 | Follow the chat model again |
| 视频清除 | Clear plugin video memory and model selection |
| 媒体模型列表 | List video and media options |
| 检查 FFmpeg | Check the available executable and encoders without downloading |
| 选择本地 FFmpeg | Select or replace a local executable and save its path |
| 安装 FFmpeg | Offer installation if no working executable is found |
| 视频进度 | Check the last generated video task |

Video adapters cover selected Qwen Token Plan, Google Gemini, OpenRouter and Volcengine Ark models. Compatible gateways can use Chat Completions video_url, Responses input_video or Gemini Interactions. Use a versioned HTTPS base URL or loopback HTTP and a provider-specific API key. OAuth-only services are unsupported. Protocol tests use mocks. Live compatibility depends on the exact model, endpoint and account.

Image generation, video generation, transcription and speech synthesis require mainland China Alibaba Cloud Token Plan. Frame-based generation sends a JPEG and prompt to Qwen Image. Position-based cropping does not segment objects.

## Set up FFmpeg

If you already have FFmpeg, send `检查 FFmpeg`. When the version, libx264 and AAC are reported, setup is complete. For offline installation, unpack a trusted [FFmpeg build](https://ffmpeg.org/download.html) and send `选择本地 FFmpeg`. Choose the executable, usually `bin\ffmpeg.exe`. Keep the program and its supporting files in place. Cancelling or choosing an invalid file leaves the previous setting intact.

## Large videos

Inline budgets are 7 MiB by default, 14 MiB for native Gemini and 44 MiB for native Ark. Only local compression requires FFmpeg. Send “检查 FFmpeg” to check for libx264 and AAC or “安装 FFmpeg” to prepare it early. Send “选择本地 FFmpeg” or click that option to select a trusted executable (Windows, macOS or Linux with Zenity). After testing the executable, the plugin stores its path in ~/.cache/dsh-omnibridge/ffmpeg/local.json. Downloads stop after 5 seconds without response headers, 10 seconds without data, or 5 minutes overall. The plugin checks the saved path, OMNIBRIDGE_FFMPEG, the plugin folder, PATH and its cache. If needed, it asks before downloading [imageio-ffmpeg 0.8.2](https://pypi.org/project/imageio-ffmpeg/0.8.2/) from PyPI, verifies both SHA-256 hashes and stores FFmpeg under ~/.cache/dsh-omnibridge/ffmpeg. No Python, admin rights or PATH changes required. Cancel to stop compression.

Downloads are configured for Windows x64/ARM64/x86 and macOS/Linux x64/ARM64. FFmpeg is not bundled. For incompatible systems or blocked downloads, install [FFmpeg](https://ffmpeg.org/download.html) manually, set OMNIBRIDGE_FFMPEG to its absolute path and restart Harness.

Oversized videos can be transcoded locally to 12 fps and split into timestamped parts. Each part costs a separate model call, including on follow-ups. Review the count before continuing. The original is unchanged.

Native Gemini and Ark can optionally upload the original via Files API (Ark up to 512 MB). Uploaded references may be reused for one hour. Clearing local state does not delete cloud files. For optional private OSS staging, see the Chinese guide. Cloud upload tests use mocks.

## Troubleshooting and upgrades

- **No tool call** — Check that OmniBridge is enabled and ask the chat model to call `video_vision`. Start a new chat after changing settings.
- **Empty list or missing key** — Check that the provider is enabled, its models are configured and the key matches the selected plan. For a custom gateway, use `配置视频模型`. The selected model must accept video.
- **Download timeout** — Use the local file picker above. If it fails, set `OMNIBRIDGE_FFMPEG` to the absolute executable path and restart Harness.
- **Upgrade** — Extract the [latest release](https://github.com/Yangself666/dsh-omnibridge/releases/latest) to a new folder. Disable the old plugin, switch the local package path or register the new directory, and enable only one copy. Restart Harness and send `视频模型列表` and `检查 FFmpeg` separately. Keep the old folder until you have verified the upgrade.

## Data and costs

Use this host plugin only in a trusted local environment. It reads files and contacts external providers. Local MP4 files may be up to 2 GB (2,000,000,000 bytes). Audio transcription still has a 7 MiB local limit. Follow-ups can resend media plus up to six previous exchanges. The main model sees the chat and tool replies. Configuring OpenRouter enables unauthenticated lookups of its public model directory. Provider charges may apply. Do not put secrets in messages or issue reports.

Run `node --test` with Node.js 22 or newer for offline tests. This is an independent community project.
