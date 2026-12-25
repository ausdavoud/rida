"""Runs PaddleOCR-VL and OmniVoice behind plain HTTP calls. Works on Kaggle, a rented GPU or your own machine.

    pip install omnivoice soundfile "paddleocr[doc-parser]"
    python worker.py ocr speak    # or just one of them

It prints one address for both. Paste that into the app under Connections. With two GPUs each model gets its own.
"""
import argparse, base64, contextlib, functools, hashlib, io, json, os, re, secrets, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY = 25 * 1024 * 1024
BATCH = 16  # paragraphs read at once; lower it if a small GPU runs out of memory


class UnknownVoice(Exception):
    """The app named a voice this worker has not heard since it started; it answers 410 and the app sends the sample again."""


def load_speak(device):
    import soundfile as sf
    import torch
    from omnivoice import OmniVoice

    model = OmniVoice.from_pretrained(
        "k2-fsa/OmniVoice", device_map=device, dtype=torch.float32 if device == "cpu" else torch.float16, load_asr=True
    )
    prompts = {}  # a book uses one voice for hundreds of passages, so receive and study each sample only once

    def speak(body):
        job = json.loads(body)
        voice = job.get("voice")
        if not voice:
            sample, transcript = base64.b64decode(job["ref_audio"]), job.get("ref_text") or None
            voice = hashlib.sha256(sample + (transcript or "").encode()).hexdigest()
            if voice not in prompts:
                with tempfile.NamedTemporaryFile(suffix=".wav") as f:
                    f.write(sample)
                    f.flush()
                    prompts[voice] = model.create_voice_clone_prompt(ref_audio=f.name, ref_text=transcript)
        if voice not in prompts:
            raise UnknownVoice
        audio = model.generate(text=job["text"], language=job.get("language") or None, voice_clone_prompt=prompts[voice])
        out = io.BytesIO()
        sf.write(out, audio[0], 24000, format="MP3")  # WAV is ten times the download, enough to stall playback at home
        return "audio/mpeg", out.getvalue(), voice

    return speak


def load_ocr(device):
    from paddleocr import PaddleOCRVL

    # The "transformers" engine runs on the PyTorch that OmniVoice already needs, so PaddlePaddle is not installed at all.
    pipeline = PaddleOCRVL(
        engine="transformers",
        engine_config={"dtype": "float16" if device.startswith("cuda") else "float32"},
        device=device.replace("cuda", "gpu"),
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
    )
    # Finding the paragraphs multiplies pixel positions, and those products overflow 16 bits.
    pipeline.paddlex_pipeline.layout_det_model.infer.float()
    # Left alone, this engine reads one paragraph at a time. Together they need padding, on the left so that every
    # paragraph's answer starts where its question ends.
    vlm = pipeline.paddlex_pipeline.vl_rec_model
    vlm.batch_sampler.batch_size = BATCH
    vlm.preprocess_images = functools.partial(vlm.preprocess_images, padding=True, padding_side="left")

    def ocr(body):
        with tempfile.NamedTemporaryFile(suffix=".jpg") as f:
            f.write(body)
            f.flush()
            page = next(iter(pipeline.predict(input=f.name))).json["res"]
        blocks = [
            {"label": b["block_label"], "text": b["block_content"], "bbox": b["block_bbox"]}
            for b in page["parsing_res_list"]
        ]
        result = {"width": page["width"], "height": page["height"], "blocks": blocks}
        return "application/json", json.dumps(result).encode()

    return ocr


def make_server(port, key, jobs, gpu=""):
    """Serves POST /key/<job> for each job, and GET /key so the app can check the address and see what it offers."""
    routes = {f"/{key}/{name}": (run, threading.Lock()) for name, run in jobs.items()}  # one page and one passage at a time

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, kind, body, voice=None):
            self.send_response(status)
            if voice:
                self.send_header("X-Voice", voice)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            with contextlib.suppress(ConnectionError):  # the listener skipped on and no longer wants this answer
                self.end_headers()
                self.wfile.write(body)

        def do_GET(self):
            if self.path != f"/{key}":
                return self.reply(404, "text/plain", b"")
            self.reply(200, "application/json", json.dumps({"jobs": sorted(jobs), "gpu": gpu}).encode())

        def do_POST(self):
            run, turn = routes.get(self.path, (None, None))
            size = int(self.headers.get("Content-Length") or 0)
            if not run or size > MAX_BODY:
                return self.reply(404 if not run else 413, "text/plain", b"")
            body = self.rfile.read(size)
            try:
                with turn:
                    began = time.monotonic()
                    answer = run(body)
                    print(f"{self.path.rsplit('/', 1)[1]}: {time.monotonic() - began:.1f} s", flush=True)
            except UnknownVoice:
                return self.reply(410, "text/plain", b"")
            except Exception as error:
                print("failed:", repr(error), flush=True)
                return self.reply(500, "text/plain", f"{type(error).__name__}: {error}".encode())
            self.reply(200, *answer)

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def open_tunnel(port):
    """Gradio's free share link: no account, new address each run. It returns only once the connection is up."""
    from gradio.networking import setup_tunnel

    address = setup_tunnel("127.0.0.1", port, secrets.token_urlsafe(32), None, None)
    return re.sub(r"^http:", "https:", address)  # it may answer http, which would expose the key


def devices():
    """Where each job runs, and a name for the hardware."""
    import torch

    count = torch.cuda.device_count()
    if count:
        name = torch.cuda.get_device_name(0)
        return {"speak": "cuda:0", "ocr": f"cuda:{min(1, count - 1)}"}, f"{count} × {name}" if count > 1 else name
    mps = torch.backends.mps.is_available()
    return {"speak": "mps" if mps else "cpu", "ocr": "cpu"}, "Apple GPU" if mps else "CPU"


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("jobs", nargs="+", choices=["ocr", "speak"])
    args.add_argument("--port", type=int, default=8765)
    args.add_argument("--tunnel", action="store_true", help="also give this worker a public address")
    args = args.parse_args()

    # The address carries a secret, because a tunnel can be reached by anyone who has it.
    key = os.environ.get("WORKER_KEY") or secrets.token_urlsafe(16)
    os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")  # dozens of bars would bury the address
    where, gpu = devices()
    jobs = {}
    for name, load in (("ocr", load_ocr), ("speak", load_speak)):
        if name in args.jobs:
            print(f"Loading {name} on {where[name]} ({gpu}). The first time it is downloaded, which takes a minute or two.", flush=True)
            jobs[name] = load(where[name])
    server = make_server(args.port, key, jobs, gpu)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = open_tunnel(args.port) if args.tunnel else f"http://127.0.0.1:{args.port}"
    print(f"\nReady. Paste this into the app under Connections:\n\n    {base}/{key}\n", flush=True)
    with contextlib.suppress(KeyboardInterrupt):  # stopping the cell is the normal way to finish
        threading.Event().wait()
