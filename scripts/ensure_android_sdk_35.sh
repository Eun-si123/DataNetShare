#!/usr/bin/env bash
# Reuse the exact SDK packages on hosted runners. Fall back to sdkmanager
# when either package is missing or appears incomplete.
set -euo pipefail

export ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"

sdk_ready() {
  local platform="$ANDROID_HOME/platforms/android-35"
  local tools="$ANDROID_HOME/build-tools/35.0.0"
  [[ -s "$platform/android.jar" &&
     -x "$tools/aapt2" && -x "$tools/apksigner" && -x "$tools/zipalign" ]] &&
    grep -Eq '^AndroidVersion\.ApiLevel[[:space:]]*=[[:space:]]*35[[:space:]]*$' "$platform/source.properties" 2>/dev/null &&
    grep -Eq '^Pkg\.Revision[[:space:]]*=[[:space:]]*35\.0\.0[[:space:]]*$' "$tools/source.properties" 2>/dev/null
}

if sdk_ready; then
  echo 'Using preinstalled Android SDK 35 and Build-Tools 35.0.0'
else
  sdk_manager="$(find "$ANDROID_HOME/cmdline-tools" -type f -path '*/bin/sdkmanager' | sort -V | tail -n 1)"
  if [[ ! -x "$sdk_manager" ]]; then
    echo 'No executable Android sdkmanager found' >&2
    exit 1
  fi
  "$sdk_manager" --install 'platforms;android-35' 'build-tools;35.0.0'
  if ! sdk_ready; then
    echo 'Android SDK 35 or Build-Tools 35.0.0 missing or incomplete after setup' >&2
    exit 1
  fi
fi

printf 'sdk.dir=%s\n' "$ANDROID_HOME" > android/local.properties
