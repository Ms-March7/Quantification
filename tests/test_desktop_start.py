"""A repeated desktop launch should use the same browser storage origin."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import app
from research import paths


class DesktopLaunch(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.local = Path(folder.name).resolve() / "local"
        for module in (paths, app):
            item = patch.object(module, "LOCAL", self.local)
            item.start()
            self.addCleanup(item.stop)

    def test_persist_fallback_and_reuse_on_release_of_old_port(self):
        self.assertEqual(app.desktop_ports()[0], 8765)
        with patch("sys.argv", ["app.py", "--open"]), \
                patch.object(app, "webbrowser") as browser, \
                patch.object(app, "LocalHTTP", side_effect=OSError) as server, \
                patch.object(app, "running_version",
                             side_effect=["Guanlan/1", "Guanlan/6", app.Handler.server_version]):
            app.main()
            self.assertEqual(server.call_count, 3)
            browser.open.assert_called_once_with("http://127.0.0.1:8767/")
        self.assertEqual(app.desktop_ports(), (8767, 8765, 8766))
        with patch("sys.argv", ["app.py", "--open"]), \
                patch.object(app, "webbrowser") as browser, patch.object(app, "LocalHTTP") as server:
            server.return_value.server_port = 8767
            app.main()
            server.assert_called_once_with(8767)
            browser.open.assert_called_once_with("http://127.0.0.1:8767/")

    def test_marker_is_not_a_redirector_and_explicit_port_wins(self):
        app.remember_port(8767)
        marker = self.local / "desktop.port"
        for raw in (b"9999", b"8766\n    87", b"127.0.0.1:8", b"http://example.org", b""):
            marker.write_bytes(raw)
            self.assertEqual(app.desktop_ports(), app.DESKTOP_PORTS)
        app.remember_port(8766)
        app.remember_port(12345)
        self.assertEqual(app.desktop_ports()[0], 8766)
        with patch("sys.argv", ["app.py", "--port", "8765", "--open"]), \
                patch.object(app, "webbrowser"), patch.object(app, "LocalHTTP", side_effect=OSError) as server, \
                patch.object(app, "running_version", return_value=app.Handler.server_version):
            app.main()
            server.assert_called_once_with(8765)
        self.assertEqual(app.desktop_ports()[0], 8765)
        with patch.object(app, "save_bytes", side_effect=OSError):
            app.remember_port(8767)
            self.assertEqual(app.desktop_ports()[0], 8765)
