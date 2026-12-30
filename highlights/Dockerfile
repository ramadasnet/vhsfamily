# Film engine: ffmpeg for video, libheif for HEIC (ffmpeg only decodes one tile of iPhone photos), OpenCV and ONNX for analysis.
FROM debian:trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libheif-examples libheif-plugin-libde265 python3-pip fonts-dejavu-core curl ca-certificates \
    && pip install --break-system-packages --no-cache-dir numpy==2.2.6 opencv-python-headless==4.12.0.88 onnxruntime==1.23.2 \
    && mkdir /models \
    && curl -fsSL -o /models/yunet.onnx https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx \
    && echo "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4  /models/yunet.onnx" | sha256sum -c \
    && curl -fsSL -o /models/silero_vad.onnx https://github.com/snakers4/silero-vad/raw/v6.2/src/silero_vad/data/silero_vad.onnx \
    && echo "1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3  /models/silero_vad.onnx" | sha256sum -c \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY engine engine
EXPOSE 8080
CMD ["python3", "-m", "engine.server"]
