import cv2
import numpy as np
from fastapi import FastAPI, UploadFile, File, HTTPException
from deepface import DeepFace

app = FastAPI(title="Face Recognition Service")

# Konfigurasi model sesuai dokumen
MODEL = "ArcFace"
DETECTOR = "retinaface"

def check_quality(img_bgr, blur_min=40.0, bright_min=60, bright_max=200):
    """Cek kualitas foto selfie sebelum ekstraksi embedding.

    ambang blur_min=40 (dikalibrasi Des 2026 dari pengukuran Laplacian
    variance): beauty-filter kamera depan ponsel ≈ 68 (diterima), foto
    buram sungguhan ≈ 29 (ditolak). Kecerahan dicek terpisah supaya foto
    gelap tidak salah dibilang buram.
    """
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    blur = cv2.Laplacian(gray, cv2.CV_64F).var()
    bright = gray.mean()

    if blur < blur_min:
        return (f"Foto terlalu buram (ketajaman {blur:.0f}, minimum {blur_min:.0f}) — "
                "coba ambil ulang dengan cahaya cukup, kamera stabil, dan lensa bersih.")
    if bright < bright_min:
        return (f"Foto terlalu gelap (kecerahan {bright:.0f}, minimum {bright_min:.0f}) — "
                "tambah cahaya di wajah Anda.")
    if bright > bright_max:
        return (f"Foto terlalu terang (kecerahan {bright:.0f}, maksimum {bright_max:.0f}) — "
                "hindari cahaya langsung dari belakang.")
    return None

@app.get("/health")
def health_check():
    """Endpoint untuk mengecek status service"""
    return {"status": "ok"}

@app.post("/encode")
async def encode_face(selfie: UploadFile = File(...)):
    """Memproses selfie tamu: validasi kualitas dan ekstraksi 1 embedding"""
    contents = await selfie.read()
    nparr = np.frombuffer(contents, np.uint8)
    img_bgr = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if img_bgr is None:
        raise HTTPException(status_code=400, detail="invalid_image")

    # 1. Cek Kualitas Selfie
    quality_issue = check_quality(img_bgr)
    if quality_issue:
        raise HTTPException(status_code=400, detail=quality_issue)

    try:
        # 2. Ekstraksi Wajah (enforce_detection=True agar error jika tidak ada wajah)
        faces = DeepFace.represent(
            img_path=img_bgr,
            model_name=MODEL,
            detector_backend=DETECTOR,
            enforce_detection=True
        )
        
        # 3. Validasi jumlah wajah di foto selfie
        if len(faces) == 0:
            raise HTTPException(status_code=400, detail="Tidak ada wajah terdeteksi — coba ambil ulang menghadap kamera.")
        if len(faces) > 1:
            raise HTTPException(status_code=400, detail="Terdeteksi lebih dari satu wajah — pastikan hanya wajah Anda yang masuk frame.")
            
        return {"embedding": faces[0]["embedding"]}
        
    except ValueError as e:
        # Menangkap error bawaan DeepFace jika wajah tidak ditemukan
        if "Face could not be detected" in str(e):
            raise HTTPException(status_code=400, detail="Tidak ada wajah terdeteksi — coba ambil ulang menghadap kamera.")
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/detect-multiple")
async def detect_multiple(foto: UploadFile = File(...)):
    """Memproses foto acara: mencari semua wajah tanpa validasi kualitas"""
    contents = await foto.read()
    nparr = np.frombuffer(contents, np.uint8)
    img_bgr = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if img_bgr is None:
        raise HTTPException(status_code=400, detail="invalid_image")

    try:
        # enforce_detection=False agar tidak error jika foto pemandangan (tanpa wajah)
        faces = DeepFace.represent(
            img_path=img_bgr,
            model_name=MODEL,
            detector_backend=DETECTOR,
            enforce_detection=False
        )
        
        # Menyaring wajah yang memiliki tingkat kepercayaan deteksi yang layak.
        # Kotak wajah (facial_area) ikut dikembalikan agar backend bisa
        # memasangkan tiap embedding dengan crop thumbnail yang tepat.
        faces_out = []
        for face in faces:
            # DeepFace mengembalikan confidence score jika tersedia
            if face.get("face_confidence", 1.0) > 0.8:
                area = face.get("facial_area") or {}
                box = None
                if all(k in area for k in ("x", "y", "w", "h")):
                    box = {
                        "x": int(area["x"]),
                        "y": int(area["y"]),
                        "w": int(area["w"]),
                        "h": int(area["h"]),
                    }
                faces_out.append({"embedding": face["embedding"], "box": box})

        return {
            "faces": faces_out,
            "embeddings": [f["embedding"] for f in faces_out],
        }
    except Exception as e:
        # Jika ada error atau tidak ada wajah terdeteksi, kembalikan list kosong
        return {"faces": [], "embeddings": []}
