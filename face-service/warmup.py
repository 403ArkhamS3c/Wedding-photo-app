"""Pra-unduh bobot model saat image dibangun (build).

Tujuannya agar permintaan pertama ke face-service tidak menunggu unduhan
bobot wajah (ArcFace + RetinaFace). Dipanggil dari Dockerfile.
"""
import numpy as np

from app import DETECTOR, MODEL
from deepface import DeepFace

# Gambar polos tanpa wajah: cukup untuk memicu unduhan bobot model & detektor
dummy = np.full((256, 256, 3), 160, dtype=np.uint8)
DeepFace.represent(
    img_path=dummy,
    model_name=MODEL,
    detector_backend=DETECTOR,
    enforce_detection=False,
)
print(f"Bobot model {MODEL} + detektor {DETECTOR} siap.")
