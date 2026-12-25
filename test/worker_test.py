"""Checks the worker's HTTP side with stand-ins for the models: python3 test/worker_test.py"""
import base64, json, pathlib, socket, struct, sys, threading, types, unittest
from unittest import mock
from urllib import error, request

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "worker"))
import worker


class WorkerTest(unittest.TestCase):
    def start(self, **jobs):
        server = worker.make_server(0, "key", jobs, "2 × Tesla T4")
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return lambda path, body=None: request.urlopen(f"http://127.0.0.1:{server.server_port}{path}", data=body, timeout=5)

    def test_speak_studies_each_voice_once(self):
        model = mock.Mock()
        model.generate.return_value = ["samples"]
        torch = mock.MagicMock()
        soundfile = types.SimpleNamespace(write=lambda out, audio, rate, **_: out.write(f"{audio}@{rate}".encode()))
        omnivoice = types.SimpleNamespace(OmniVoice=mock.Mock(from_pretrained=mock.Mock(return_value=model)))
        with mock.patch.dict(sys.modules, torch=torch, soundfile=soundfile, omnivoice=omnivoice):
            post = self.start(speak=worker.load_speak("cuda:0"))
        job = {"text": "Hi", "ref_audio": base64.b64encode(b"wav").decode(), "ref_text": None}
        for _ in range(2):
            with post("/key/speak", json.dumps(job).encode()) as res:
                self.assertEqual((res.headers["Content-Type"], res.read()), ("audio/mpeg", b"samples@24000"))
                voice = res.headers["X-Voice"]
        with post("/key/speak", json.dumps({"text": "Hi", "voice": voice}).encode()) as res:
            self.assertEqual(res.read(), b"samples@24000")
        self.assertIsNone(model.generate.call_args.kwargs["language"])
        with post("/key/speak", json.dumps({"text": "Oui", "voice": voice, "language": "French"}).encode()):
            self.assertEqual(model.generate.call_args.kwargs["language"], "French")
        self.assertEqual(model.create_voice_clone_prompt.call_count, 1)
        with self.assertRaises(error.HTTPError) as caught:
            post("/key/speak", json.dumps({"text": "Hi", "voice": "never heard"}).encode())
        self.assertEqual(caught.exception.code, 410)
        caught.exception.close()

    def test_ocr_returns_blocks(self):
        page = {"width": 1, "height": 2, "parsing_res_list": [{"block_label": "text", "block_content": "Hi", "block_bbox": [0, 0, 1, 1]}]}
        pipeline = mock.Mock()
        pipeline.predict.return_value = iter([types.SimpleNamespace(json={"res": page})])
        paddleocr = types.SimpleNamespace(PaddleOCRVL=mock.Mock(return_value=pipeline))
        with mock.patch.dict(sys.modules, paddleocr=paddleocr):
            post = self.start(ocr=worker.load_ocr("cuda:1"))
        self.assertEqual(paddleocr.PaddleOCRVL.call_args.kwargs["device"], "gpu:1")
        with post("/key/ocr", b"jpg") as res:
            self.assertEqual(json.load(res), {"width": 1, "height": 2, "blocks": [{"label": "text", "text": "Hi", "bbox": [0, 0, 1, 1]}]})

    def test_wrong_key_is_404_and_a_crash_is_reported(self):
        post = self.start(speak=mock.Mock(side_effect=ValueError("no sound")))
        for path, body, status in [("/other/speak", b"{}", 404), ("/key/ocr", b"", 404), ("/other", None, 404), ("/key/speak", b"{}", 500)]:
            with self.assertRaises(error.HTTPError) as caught:
                post(path, body)
            self.assertEqual(caught.exception.code, status)
            caught.exception.close()

    def test_a_listener_who_leaves_early_causes_no_error(self):
        called, left = threading.Event(), threading.Event()

        def slow(body):
            called.set()
            left.wait(5)
            return "audio/mpeg", b"x" * 5_000_000

        server = worker.make_server(0, "key", {"speak": slow})
        server.daemon_threads = False  # so that closing the server waits for the answer
        server.handle_error = mock.Mock()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with socket.create_connection(server.server_address) as listener:
            listener.sendall(b"POST /key/speak HTTP/1.1\r\nContent-Length: 0\r\n\r\n")
            called.wait(5)
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))  # leave at once
        left.set()
        server.shutdown()
        server.server_close()
        server.handle_error.assert_not_called()

    def test_the_address_says_what_it_offers(self):
        with self.start(speak=mock.Mock(), ocr=mock.Mock())("/key") as res:
            self.assertEqual(json.load(res), {"jobs": ["ocr", "speak"], "gpu": "2 × Tesla T4"})

    def test_each_model_gets_its_own_gpu(self):
        cuda = types.SimpleNamespace(device_count=mock.Mock(side_effect=[2, 1]), get_device_name=lambda _: "T4")
        with mock.patch.dict(sys.modules, torch=types.SimpleNamespace(cuda=cuda)):
            self.assertEqual(worker.devices(), ({"speak": "cuda:0", "ocr": "cuda:1"}, "2 × T4"))
            self.assertEqual(worker.devices(), ({"speak": "cuda:0", "ocr": "cuda:0"}, "T4"))

    def test_tunnel_address_is_always_encrypted(self):
        networking = types.SimpleNamespace(setup_tunnel=mock.Mock(return_value="http://abc.gradio.live"))
        with mock.patch.dict(sys.modules, {"gradio": mock.Mock(), "gradio.networking": networking}):
            self.assertEqual(worker.open_tunnel(8765), "https://abc.gradio.live")

    def test_notebook_carries_this_worker(self):
        folder = pathlib.Path(worker.__file__).parent
        cells = ["".join(cell["source"]) for cell in json.loads((folder / "kaggle.ipynb").read_text())["cells"]]
        self.assertIn("%%writefile worker.py\n" + (folder / "worker.py").read_text(), cells)


if __name__ == "__main__":
    unittest.main()
