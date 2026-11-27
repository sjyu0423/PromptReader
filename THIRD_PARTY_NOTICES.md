# Third-party notices

The release contains PromptReader source, configuration, documentation, icons, and synthetic demonstrations. It has zero npm runtime dependencies. Node.js, Chrome, macOS speech, optional uv and Python, and experimental ElevenLabs are obtained separately under their respective terms.

| Component | License and attribution |
| --- | --- |
| Kokoro-82M v1.0 | The upstream model card declares Apache-2.0. The FP16 ONNX conversion and voice archive are pinned to the upstream release. Preserve applicable attribution and notices, and review provenance for the exact pack before redistribution. [hexgrad](https://huggingface.co/hexgrad/Kokoro-82M) · [ONNX release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) · [voice inventory](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) |
| kokoro-onnx and ONNX Runtime | MIT. [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx/blob/main/LICENSE) · [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| phonemizer and eSpeak NG | GPL speech components. The separate MIT espeakng-loader wrapper does not relicense the runtime it loads. Redistributors must resolve applicable corresponding-source and notice obligations before distributing binaries. [phonemizer](https://github.com/bootphon/phonemizer/blob/master/LICENSE) · [eSpeak NG](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) · [espeakng-loader](https://github.com/thewh1teagle/espeakng-loader/blob/main/LICENSE) |
| SoundFile | BSD-licensed wrapper. Platform wheels can include LGPL libsndfile. Review applicable binary notices and source and library-replacement obligations before redistribution. [SoundFile](https://github.com/bastibe/python-soundfile) · [libsndfile](https://libsndfile.github.io/libsndfile/) |
| Other optional Python packages | attrs, cffi, cloudpickle, dlinfo, flatbuffers, joblib, numpy, packaging, protobuf, pycparser, and typing_extensions are listed with exact versions and hashes in the [requirements file](scripts/kokoro-requirements.txt). Package metadata includes MIT-family, BSD, Apache, PSF, and mixed bundled-component licenses. |

The source archive contains no Kokoro weights, voice archives, Python wheels, virtual environments, or GPL/LGPL binaries. The project’s license applies to PromptReader’s own source. The browser integrations are independent of OpenAI, Google, and ElevenLabs.
