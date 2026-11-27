# Voice engine comparison

**macOS native speech** remains the installation-free default. **Kokoro** is available as an optional local neural provider in M2.2. Start with Heart, Bella, Fenrir, or Emma for technical narration and compare them at your listening speed. Actual listening quality varies by passage, voice, and playback rate.

## Comparison

| Criterion | macOS native | Kokoro on Apple Silicon | ElevenLabs API | Browser-native speech |
| --- | --- | --- | --- | --- |
| Quality and intelligibility at 2× | Varies by voice. Compare Samantha with a downloaded enhanced or premium voice. | Neural voices are a candidate for more natural prosody. Check acronyms, decimals, and phrasing at 2×. | Cloud neural voices offer several trade-offs between expressiveness and latency. Audition with the same pitch-preserving player. | Depends on the voice exposed by the browser and OS. Check rate behavior and intelligibility per platform. |
| Generation latency | Measured locally. A process starts for every uncached segment. | Measured with a resident ONNX Runtime session. Startup includes loading the model. | Vendor reports roughly 100 ms median to first audio for selected low-latency models. Network round trips and full-segment completion add latency. | Voice startup and buffering depend on the browser and service. |
| Resources | Small Node service and short-lived native processes. The system speech daemon runs separately. | Tested FP16 model and voice pack total about 192 MB of assets, plus Python dependencies and inference memory. | Local work is mainly network I/O, audio decoding, and caching. Model compute runs remotely. | No separate companion process to install. Browser and OS services supply the voice. |
| Cost and offline use | Included with macOS. Installed voices can run offline. Extra voice downloads need an initial connection. | MIT inference package and Apache-2.0 model. Can run offline after installation and download. | Account and API credentials required. Usage is subject to the provider's limits and pricing, and synthesis needs a connection. | The API has no usage fee. Offline availability depends on whether the selected voice reports a local service. |
| Installation | Node.js, Chrome, and an installed macOS voice. | Python environment, ONNX Runtime, compatible model, and voice pack. | Network access and API credential handling. | Browser support and available voices. |
| Audio caching | Voice renders PCM WAV files that can be cached and replayed at independent rates. | Inference returns PCM samples that can be packaged and cached. | API returns audio bytes that can be cached subject to applicable terms. | Web Speech exposes utterance playback and events without an audio export interface for the app's cache. |
| Chrome extension fit | A local reader tab or native companion can retain the WAV and cache workflow. | The same companion approach can support a resident model. Bundling a model in the extension would add significant weight. | A credential-holding backend would add a deployment dependency. | Easy to prototype in an extension page with a web speech adapter. Playback and cache behavior differ from the WAV path. |

Sources for platform capabilities and vendor figures. [Apple voice setup](https://support.apple.com/en-euro/guide/mac-help/mchlp2290/27/mac/27), [Kokoro source](https://github.com/hexgrad/kokoro), [ONNX runtime integration and license](https://github.com/thewh1teagle/kokoro-onnx), [model sizes and hashes](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1), [ElevenLabs API documentation](https://elevenlabs.io/docs/overview/intro), [ElevenLabs API pricing](https://elevenlabs.io/pricing/api), [Web Speech API specification](https://webaudio.github.io/web-speech-api/), [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

Quality assessments above identify listening hypotheses. The headless runs generated samples and verified decode and timing. Listening quality, intelligibility, and actual pitch and gap perception at 2× still need human evaluation. ElevenLabs and Web Speech had a documentation review. Browser-native voices and cloud performance were outside the local timing run. No API credentials were used.

## M0 headless benchmarks

Measured on Apple Silicon Mac18,5 with 16 GiB unified memory, macOS 27.2.1 and Node 26.12.0. Kokoro used `af_heart`, kokoro-onnx 0.6.1, ONNX Runtime 1.32.0 and the v1.1 release of the English FP16 model.

| Metric | macOS Samantha | Kokoro FP16 |
| --- | ---: | ---: |
| Model initialization | Managed by macOS | 358 ms |
| First synthesis | 817 ms | 939 ms |
| Subsequent synthesis median / p95 | 640 / 663 ms | 603 / 742 ms |
| Median source-audio duration at 1× | 3.47 s | 4.03 s |
| Synthesis time relative to 2× audio median / p95 | 36% / 44% | 30% / 33% |
| Measured peak process resident memory | 24.4 MiB for one representative `say` process | 723.6 MiB for Python and resident model |

The native benchmark's Node process peaked at 82.8 MiB. The separate `say` measurement excludes the macOS speech daemon. The memory figures describe their named processes and cannot be summed into comparable full-system totals.

The core segmented 10,000 words into 1,000 units in **1.32 ms median and 1.85 ms p95** over 50 timed runs. An in-memory 128 KiB cache hit took **0.125 µs median and 0.208 µs p95** over 10,000 lookups. That measurement excludes media setup and decoding.

Each local engine synthesized the same ten sentence inputs three times. Median and p95 generation exclude the first request. Native timing includes launching `say`, temporary file I/O, synthesis, file validation, and cleanup. Kokoro timing covers local preprocessing and inference with a loaded session and an in-memory waveform. The startup metric is model initialization, excluding Python imports. The ratio divides synthesis time by the corresponding audio duration at 2×. These measurements exclude browser decoding and audio hardware latency. The first request is the first sample in that benchmark process. macOS speech assets may already be warm from earlier system use.

## Reproduce

From the repository:

```sh
npm run bench
npm run bench -- --core-only
```

Kokoro evaluation is optional. These commands create an isolated temporary environment, download public assets, and benchmark them without audio output.

```sh
bench_dir="$(mktemp -d)"
uv venv --python 3.12 "$bench_dir/venv"
uv pip install --python "$bench_dir/venv/bin/python" 'kokoro-onnx==0.6.1' 'onnxruntime==1.32.0'
base=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1
curl -fL "$base/kokoro-v1.0.fp16.onnx" -o "$bench_dir/model.onnx"
curl -fL "$base/voices-v1.0.bin" -o "$bench_dir/voices.bin"
shasum -a 256 "$bench_dir/model.onnx" "$bench_dir/voices.bin"
"$bench_dir/venv/bin/python" bench/kokoro.py "$bench_dir/model.onnx" "$bench_dir/voices.bin"
```

For a manual A/B test, export the first benchmark input from both engines, then listen at 2× using a player with pitch correction enabled. Use the [README sample](README.md#manual-listening-test) in the local reader for a broader macOS audition. Mark skipped words, unclear acronyms and numbers, clipping, and awkward pauses. Recheck unclear audio at 1.5×.

```sh
"$bench_dir/venv/bin/python" bench/kokoro.py "$bench_dir/model.onnx" "$bench_dir/voices.bin" --sample-wav "$bench_dir/kokoro.wav"
node --input-type=module -e 'import snippets from "./bench/snippets.json" with { type: "json" }; process.stdout.write(snippets[0]);' > "$bench_dir/input.txt"
/usr/bin/say -v Samantha -r 180 --file-format=WAVE --data-format=LEI16@22050 -f "$bench_dir/input.txt" -o "$bench_dir/samantha.wav"
```

## M2.2 implementation choice

| Implementation | Quality and performance evidence | Setup and distribution |
| --- | --- | --- |
| Hexgrad Python and PyTorch | Direct reference for model and voice behavior. This milestone did not measure its throughput, cold load or resident memory. | Requires a separate PyTorch environment and weight acquisition. Reference code and weights are Apache-2.0. |
| Kokoro ONNX CPU with FP16 | Selected. Upstream reports 0.999 spectral correlation against FP32 for this export. The resident worker has measured throughput, startup and memory below. Correlation alone does not establish listening quality. | Isolated Python 3.12, pinned ONNX Runtime and phonemizer, and two checksum-verified local files. Works without a GPU-specific runtime. |
| MLX Audio and Kokoro | Apple Silicon GPU acceleration is a candidate for higher throughput. This milestone did not acquire MLX weights, compare perceptual quality or measure startup, latency or resident memory. | Adds Apple-specific dependencies and separately acquired model and voice artifacts. Bundled builds require their own dependency and license review. |

The ONNX implementation reuses the assets measured at M0 and needs about 192 MB of model downloads for an empty installation. FP16 retains higher upstream correlation than their INT8 export. Four CPU threads with thread spinning off keep a single inference session resident. The model generates speech at natural speed, including when browser playback is set to 4×. [Hexgrad Python](https://github.com/hexgrad/kokoro) · [Hexgrad model and voice catalog](https://huggingface.co/hexgrad/Kokoro-82M) · [ONNX release and checksums](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) · [MLX Audio](https://github.com/prince-canuma/mlx-audio)

### M2.2 headless measurements

Apple M6, 16 GiB unified memory, macOS 27.2.1. Identical ten sentences, two passes per engine. The first sample is separate from the warm latency statistics. Cold starts refer to a new provider process and exclude browser decoding and audio hardware. The macOS speech daemon may already be warm.

| Metric | Samantha | Kokoro Heart |
| --- | ---: | ---: |
| Voice inventory or model preparation | 322 ms | 506 ms |
| First synthesis after preparation | 979 ms | 1,056 ms |
| Cold time to first WAV, including preparation | 1,302 ms | 1,562 ms |
| Warm synthesis median / p95 | 638 / 685 ms | 729 / 812 ms |
| Warm source-audio seconds generated per synthesis second | 5.61 | 5.51 |
| Peak RSS for named process | 24.3 MiB (`say`) | 734.2 MiB (Python worker) |
| Warm first WAV during 2× / 4× buffer run | 663 / 878 ms | 853 / 865 ms |
| Total controller transition wait at 2× / 4× | 4.27 / 2.28 ms | 3.51 / 2.12 ms |

The `say` peak is from one representative clip and excludes the macOS speech daemon. Kokoro RSS covers the resident model, Python, native dependencies and synthesis in that process. The buffer test rendered all ten sentences once at each speed using a silent clock based on WAV duration. Neither engine had a transition wait above 20 ms in those runs. The fixture uses ordinary sentence lengths. Short clips, concurrent load, and browser media startup can still cause gaps at 4×.

Synthesis time as a share of each sentence's playback duration, reported as median / p95.

| Playback | Samantha | Kokoro Heart |
| --- | ---: | ---: |
| 1× | 18% / 22% | 18% / 21% |
| 2× | 37% / 45% | 36% / 41% |
| 3× | 55% / 67% | 54% / 61% |
| 4× | 73% / 89% | 72% / 82% |

The Kokoro disk-cache benchmark reused the same 217,644-byte WAV in all 50 requests at **0.151 ms median / 0.647 ms p95**. It measured the service call and disk read, without HTTP or browser decode. Reproduce with `npm run bench:kokoro`. Append a directory to export a shared passage as Samantha, Heart, Bella, Fenrir and Emma without playing it.

### Paragraph prosody and timing

A three-sentence Kokoro paragraph containing an abbreviation, decimal and acronym took 1.80 s in `create_timed(continuous=True)`. The same sentences took 1.86 s total as individual clips. The paragraph output reports phonemes with start and end times. It provides no direct mapping to source character offsets, which change during phonemization and normalization. The paragraph also delays first audio until the longer clip is ready. M2.2 therefore keeps sentence generation and paragraph-level transport. A future paragraph renderer needs sentence alignment verified against abbreviations, Unicode and technical notation before enabling slicing or replay. [Kokoro ONNX timed synthesis](https://github.com/thewh1teagle/kokoro-onnx/blob/main/src/kokoro_onnx/__init__.py)

### Licensing and redistribution

- The Hexgrad Kokoro-82M model and supplied source voice styles are Apache-2.0. PromptReader uses the ONNX project’s v1.1 asset release of the v1.0 checkpoint and voice pack. Retain upstream copyright, license and applicable notices, document any asset modifications, and preserve source provenance if redistributing them. [Hexgrad model repository](https://huggingface.co/hexgrad/Kokoro-82M) · [Pinned asset release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1)
- The Kokoro ONNX adapter and ONNX Runtime are MIT. NumPy includes BSD and other notices. The eSpeak loader wrapper is MIT, while eSpeak NG and Phonemizer carry GPL terms. Keep the worker dependencies separate from the distributed Chrome extension and repository. Before bundling the Python worker or its wheels in a public installer, inventory their notices and review the applicable GPL and corresponding-source obligations. [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx) · [ONNX Runtime](https://github.com/microsoft/onnxruntime) · [NumPy license](https://github.com/numpy/numpy/blob/main/LICENSE.txt) · [eSpeak loader](https://github.com/thewh1teagle/espeakng-loader) · [eSpeak NG](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) · [Phonemizer](https://github.com/bootphon/phonemizer/blob/master/LICENSE)
- The repository and extension contain no weights, voice packs, virtual environments or user caches. Setup links a verified local kit or downloads the assets only when invoked with `--download`. Runtime reads only local model paths and disables ONNX telemetry before importing the runtime. Select a project code license separately before publishing. [ONNX Runtime telemetry controls](https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md)

## M2 ElevenLabs adapter

| Model | ID | Use in PromptReader | Published maximum characters |
| --- | --- | --- | ---: |
| Eleven Flash v2.5 | `eleven_flash_v2_5` | Recommended first choice for lower synthesis latency | 40,000 |
| Eleven Multilingual v2 | `eleven_multilingual_v2` | Compare prosody for narration | 10,000 |
| Eleven v3 | `eleven_v3` | Expressive voices where supported by the API key and voice | 5,000 |

The adapter uses the fixed ElevenLabs API origin, paginated `GET /v2/voices`, and `POST /v1/text-to-speech/{voice_id}?output_format=pcm_24000`. It keeps provider speed at 1 where supported and uses discrete stability values for v3. Output is wrapped as mono WAV after limited digital-silence trimming. Short expansions for C++, C# and .NET are applied before estimating cost and synthesis. [ElevenLabs models](https://elevenlabs.io/docs/overview/models), [Voice inventory](https://elevenlabs.io/docs/api-reference/voices/search), [Speech generation and output formats](https://elevenlabs.io/docs/api-reference/text-to-speech/convert), [Voice settings](https://elevenlabs.io/docs/api-reference/voices/settings/get)

As of November 26, 2026, the official API pricing page displayed **$0.04 per 1,000 characters** for Flash/Turbo and **$0.08** for Multilingual v2 and v3. On those example rates, 10,000 uncached characters are about $0.40 for Flash and $0.80 for Multilingual v2 or v3, before included credits or account adjustments. ElevenLabs separately documents 0.5–1 credit per Flash v2.5 character and 1 per Multilingual v2 character. PromptReader reserves one credit per input code unit as a conservative estimate for supported standard-rate voices. It reconciles `character-cost` when returned. Actual rates depend on the account and model. Cached playback and speed changes have no synthesis charge. [ElevenLabs API pricing](https://elevenlabs.io/pricing/api), [ElevenLabs credit FAQ](https://elevenlabs.io/pricing), [Response cost metadata](https://elevenlabs.io/docs/api-reference/introduction)

### Paragraph timing investigation

ElevenLabs provides complete and streaming speech-with-timing endpoints. They can produce one uninterrupted paragraph rendering with character start and end times. A production paragraph implementation should require monotonic timing coverage for every source sentence, map original character indices through normalization, and store the full audio and sentence-window offsets under a single cache entry. Seeking or slow replay would then use the same charged audio, with acceleration applied locally. Layout such as Markdown, Unicode surrogate pairs, punctuation, and normalized numbers needs fixture coverage.

M2 ships sentence synthesis. Offset-based paragraph slicing needs live alignment validation. If alignment is missing or ambiguous, the player should give a choice using the paragraph audio it already paid for or explicitly authorizing sentence synthesis. Automatically billing both forms could duplicate charges. Sentence requests limit unread generation and keep existing seek, cost, and cache semantics predictable. There is no live ElevenLabs latency or listening-quality measurement in M2. The test doubles verify request shape, audio decoding and cost behavior. [Create speech with timing](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps), [Stream speech with timing](https://elevenlabs.io/docs/api-reference/text-to-speech/stream-with-timestamps)

### Local cache benchmark

`npm run bench:cache` measured 50 misses and then 50 disk hits for 96,044-byte WAVs over loopback on the Apple Silicon development Mac. The disk hit was **0.351 ms median / 0.527 ms p95**. The mocked miss, including reservation, PCM wrapping, receipt handling and disk commit, was **1.188 ms median / 2.654 ms p95**. All 50 hits reused cached audio. The miss figures exclude ElevenLabs network, synthesis and device playback.
