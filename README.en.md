# OmniBridge for DeepSeek Harness

[中文说明](README.md) · [Releases](https://github.com/Yangself666/dsh-omnibridge/releases) · [MIT](LICENSE)

Ask follow-up questions about an MP4 without changing your chat model. On Windows, use a frame from the same video as a reference for image generation.

## Install

1. Download the [source ZIP](https://github.com/Yangself666/dsh-omnibridge/archive/refs/heads/main.zip) and extract it to a permanent directory, or clone this repository.
2. In the Harness plugin manager, add the local package directory containing `package.json` and `cordis.patch.yml`. Enable OmniBridge. Disable any older `video-vision` installation first to prevent duplicate tool names.
3. Configure your provider and API key in Harness. Choose a tool-capable chat model in standard mode and start a new conversation.

Developed against DeepSeek Harness Desktop 0.3.0-rc.1 on Windows. No build step or third-party runtime dependencies. Frame extraction requires Windows PowerShell, WPF and a compatible media decoder.

## Try it

Attach a local MP4 using @ and ask “What happens at three seconds?” Then ask “Make a portrait of the dog on the left using the video as a reference.” Check the file, timestamp, crop, prompt and destination before approving.

Ask the agent to use `video_vision` for video questions and `token_plan_media` for generation. For exact controls, send one command on its own. The menus and control commands currently use Chinese.

| Command | Meaning |
| --- | --- |
| 视频模型列表 | List detected video models |
| 选择视频模型 | Pin a video model for this session |
| 配置视频模型 | Select a configured model and protocol manually |
| 跟随当前模型 | Follow the chat model again |
| 视频清除 | Clear plugin video memory and model selection |
| 视频进度 | Check the last generated video task |

Video adapters cover selected Qwen Token Plan, Google Gemini, OpenRouter and Volcengine Ark models. Compatible gateways can use Chat Completions video_url, Responses input_video or Gemini Interactions. Use a versioned HTTPS base URL or loopback HTTP and a provider-specific API key. OAuth-only services are unsupported. Protocol tests use mocks. Live compatibility depends on the exact model, endpoint and account.

Image generation, video generation, transcription and speech synthesis require mainland China Alibaba Cloud Token Plan. Frame-based generation sends a JPEG and prompt to Qwen Image. Position-based cropping does not segment objects.

## Large videos in 0.5.0

Inline budgets are 7 MiB by default, 14 MiB for native Gemini and 44 MiB for native Ark. Install [FFmpeg](https://ffmpeg.org/download.html) with libx264 and AAC beside the plugin, on PATH, or set OMNIBRIDGE_FFMPEG to its absolute path. Restart Harness. FFmpeg is not bundled. Oversized videos can be transcoded locally to 12 fps and split into timestamped parts. Each part costs a separate model call, including on follow-ups. Review the count before continuing. The original is unchanged.

Native Gemini and Ark can optionally upload the original via Files API (Ark up to 512 MB). Uploaded references may be reused for one hour. Clearing local state does not delete cloud files. For optional private OSS staging, see the Chinese guide. Cloud upload tests use mocks.

## Data and costs

Use this host plugin only in a trusted local environment. It reads files and contacts external providers. Local MP4 files may be up to 2 GB (2,000,000,000 bytes). Audio transcription still has a 7 MiB local limit. Follow-ups can resend media plus up to six previous exchanges. The main model sees the chat and tool replies. Configuring OpenRouter enables unauthenticated lookups of its public model directory. Provider charges may apply. Do not put secrets in messages or issue reports.

Run `node --test` with Node.js 22 or newer for offline tests. This is an independent community project.
