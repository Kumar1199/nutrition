import cv2
import numpy as np

def decode_and_preprocess(image: np.ndarray, max_dimension: int = 2400) -> np.ndarray:
    """Conservative denoise/contrast pass; input image remains untouched by caller."""
    h, w = image.shape[:2]
    scale = min(1.0, max_dimension / max(h, w))
    if scale < 1: image = cv2.resize(image, (int(w*scale), int(h*scale)), interpolation=cv2.INTER_AREA)
    # Mild denoising preserves fine punctuation and small decimal marks.
    denoised = cv2.fastNlMeansDenoisingColored(image, None, 3, 3, 7, 21)
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.4, tileGridSize=(8,8))
    return cv2.cvtColor(cv2.merge((clahe.apply(l), a, b)), cv2.COLOR_LAB2BGR)
