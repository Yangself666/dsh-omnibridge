# OmniBridge for DeepSeek Harness

[中文说明](README.md) · [Releases](https://github.com/Yangself666/dsh-omnibridge/releases) · [MIT](LICENSE)

Ask follow-up questions about an MP4 without changing your chat model. On Windows, use a frame from the same video as a reference for image generation.

## Install

1. Download a release source ZIP and extract it to a permanent directory, or clone this repository.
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

## Data and costs

Use this host plugin only in a trusted local environment. It reads files and contacts external providers. The local input limit is 7 MiB. Each follow-up resends the MP4 or its HTTPS URL plus up to six previous exchanges. The main model sees the chat and tool replies. Configuring OpenRouter enables unauthenticated lookups of its public model directory. Provider charges may apply. Do not put secrets in messages or issue reports.

Run `node --test` with Node.js 22 or newer for offline tests. This is an independent community project.
