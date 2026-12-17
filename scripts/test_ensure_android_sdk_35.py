"""Exercise hosted-runner cache hit and sdkmanager fallback without networking."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("ensure_android_sdk_35.sh").resolve()
MAKE_PACKAGES = r"""
platform="$ANDROID_HOME/platforms/android-35"
tools="$ANDROID_HOME/build-tools/35.0.0"
mkdir -p "$platform" "$tools"
printf 'jar' > "$platform/android.jar"
printf 'AndroidVersion.ApiLevel=35\r\n' > "$platform/source.properties"
printf 'Pkg.Revision = 35.0.0\n' > "$tools/source.properties"
for tool in aapt2 apksigner zipalign; do
  printf '#!/bin/bash\nexit 0\n' > "$tools/$tool"
  chmod +x "$tools/$tool"
done
"""


class EnsureAndroidSdkTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name)
        self.sdk = self.repo / "fake SDK"
        self.marker = self.repo / "sdkmanager-args"
        self.properties = self.repo / "android/local.properties"
        self.properties.parent.mkdir()
        self.env = {**os.environ, "ANDROID_HOME": str(self.sdk),
                    "MARKER": str(self.marker)}

    def manager(self, code):
        manager = self.sdk / "cmdline-tools/19/bin/sdkmanager"
        manager.parent.mkdir(parents=True)
        manager.write_text('#!/bin/bash\nset -eu\nprintf "%s\\n" "$@" > "$MARKER"\n' + code)
        manager.chmod(0o755)

    def run_setup(self):
        return subprocess.run(
            ["bash", str(SCRIPT)], cwd=self.repo, env=self.env,
            capture_output=True, text=True, check=False,
        )

    def seed(self):
        subprocess.run(["bash", "-ec", MAKE_PACKAGES], env=self.env, check=True)

    def assert_ready(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.properties.read_text(), f"sdk.dir={self.sdk}\n")

    def assert_exact_install(self):
        self.assertEqual(self.marker.read_text().splitlines(), [
            "--install", "platforms;android-35", "build-tools;35.0.0",
        ])

    def test_warm_install_does_not_run_manager(self):
        self.seed()
        self.manager("exit 91\n")
        self.assert_ready(self.run_setup())
        self.assertFalse(self.marker.exists())

    def test_warm_without_cmdline_tools(self):
        self.seed()
        self.assert_ready(self.run_setup())

    def test_cold_installs_exact_packages(self):
        self.manager(MAKE_PACKAGES)
        self.assert_ready(self.run_setup())
        self.assert_exact_install()

    def test_wrong_package_version_runs_fallback(self):
        self.seed()
        (self.sdk / "build-tools/35.0.0/source.properties").write_text("Pkg.Revision=35.0.1\n")
        self.manager(MAKE_PACKAGES)
        self.assert_ready(self.run_setup())
        self.assert_exact_install()

    def test_missing_tool_runs_fallback(self):
        self.seed()
        (self.sdk / "build-tools/35.0.0/aapt2").unlink()
        self.manager(MAKE_PACKAGES)
        self.assert_ready(self.run_setup())
        self.assert_exact_install()

    def test_successful_installer_without_packages_fails(self):
        self.manager("exit 0\n")
        result = self.run_setup()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("missing or incomplete", result.stderr)
        self.assert_exact_install()
        self.assertFalse(self.properties.exists())

    def test_installer_error_is_propagated(self):
        self.manager("exit 37\n")
        self.assertEqual(self.run_setup().returncode, 37)
        self.assert_exact_install()
        self.assertFalse(self.properties.exists())

    def test_cold_without_manager_fails(self):
        (self.sdk / "cmdline-tools").mkdir(parents=True)
        result = self.run_setup()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No executable Android sdkmanager", result.stderr)
        self.assertFalse(self.properties.exists())


if __name__ == "__main__":
    unittest.main()
