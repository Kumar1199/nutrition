import os
from threading import Lock
import numpy as np

class OCRService:
    """PaddleOCR 3.x mobile detector/recognizer, initialized lazily and reused."""
    def __init__(self): self.pipeline = None; self.lock = Lock()
    @property
    def ready(self): return self.pipeline is not None
    def _initialize(self):
        if self.pipeline is not None: return
        model_dir = os.getenv('PADDLEOCR_MODEL_DIR')
        if model_dir:
            import paddlex
            paddlex.pretrain_dir = model_dir
        from paddleocr import PaddleOCR
        self.pipeline = PaddleOCR(
            text_detection_model_name=os.getenv('PADDLEOCR_DET_MODEL', 'PP-OCRv5_mobile_det'),
            text_recognition_model_name=os.getenv('PADDLEOCR_REC_MODEL', 'PP-OCRv5_mobile_rec'),
            device=os.getenv('PADDLE_DEVICE', 'cpu'),
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )
    async def predict(self, image: np.ndarray):
        # CPU inference is serialized; request concurrency stays bounded.
        with self.lock:
            self._initialize()
            predictions = list(self.pipeline.predict(image))
        lines = []
        for result in predictions:
            data = getattr(result, 'json', result)
            if isinstance(data, dict) and 'res' in data: data = data['res']
            if not isinstance(data, dict): continue
            texts = data.get('rec_texts', []); scores = data.get('rec_scores', []); boxes = data.get('rec_polys', data.get('dt_polys', []))
            for i, text in enumerate(texts):
                box = np.asarray(boxes[i]).tolist() if i < len(boxes) else []
                lines.append({'text': str(text), 'confidence': float(scores[i]) if i < len(scores) else 0.0, 'box': box})
        return lines
