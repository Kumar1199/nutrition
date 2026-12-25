# PaddleOCR browser model assets

This directory contains official PaddleOCR PP-OCRv5 mobile ONNX inference archives, downloaded from PaddlePaddle's model CDN on 2026-12-25 without modification:

- `PP-OCRv5_mobile_det_onnx_infer.tar` — 4,843,520 bytes; SHA-256 `781056046C9ED77A15C94681605DB6A0F62317C2E9CCE6931C71DA2478D4BC30`.
- `PP-OCRv5_mobile_rec_onnx_infer.tar` — 16,701,440 bytes; SHA-256 `F7E792BC836F36E7EF895AD47C426D75B0B75B1650CAA6D63FE9418441FFBA8C`.

Both official Hugging Face model cards identify Apache-2.0 licensing: [detector](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx) and [recognizer](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx). A copy of the PaddleOCR Apache-2.0 license is in `LICENSE-PaddleOCR.txt`. PaddleOCR attribution is retained. No model weights were altered or fine-tuned.

The application requests these model archives only for local browser inference. They are cached in the browser Cache API after successful download. Images are not sent to a server in browser mode.
