#!/bin/sh
# Builds JTVX-v<version>.apk with plain SDK tools (no Gradle).
# Needs: Android SDK (platform 34 + build-tools), JDK 17+, Go. Signing: JTVX_KEYS points at a folder with jtvx-release.jks + jtvx-release.pass.
# Env: VERSION_NAME, VERSION_CODE, ABIS, DEBUG=1 (web inspection on, for the emulator).
set -e
cd "$(dirname "$0")"
APP=$(pwd)
SDK=${ANDROID_HOME:-$HOME/Library/Android/sdk}
BT=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)
JAR=$SDK/platforms/android-34/android.jar
KEYS=${JTVX_KEYS:-$HOME/Desktop/work/jtvx-keys}
VERSION_NAME=${VERSION_NAME:-1.0.0}
VERSION_CODE=${VERSION_CODE:-10000}
ABIS=${ABIS:-arm64-v8a armeabi-v7a}   # add x86_64 for Intel emulators
MIN=23
[ -f "$KEYS/jtvx-release.jks" ] || { echo "no signing key in $KEYS" >&2; exit 1; }
rm -rf build && mkdir -p build/classes build/dex

for abi in $ABIS; do
  case $abi in arm64-v8a) arch=arm64;; armeabi-v7a) arch=arm;; x86_64) arch=amd64;; *) echo "unknown ABI $abi" >&2; exit 1;; esac
  (cd ../src && GOTOOLCHAIN=go1.26.12 CGO_ENABLED=0 GOOS=linux GOARCH=$arch GOARM=7 go build -trimpath -ldflags="-s -w" -o "$APP/build/lib/$abi/libjiotvgo.so" .)
done

MANIFEST=AndroidManifest.xml OUT=JioTVx-v$VERSION_NAME.apk
if [ -n "$DEBUG" ]; then
  sed 's|<application|<application android:debuggable="true"|' AndroidManifest.xml > build/AndroidManifest.xml
  MANIFEST=build/AndroidManifest.xml OUT=build/JioTVx-debug.apk
fi
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/app.apk -I "$JAR" --manifest $MANIFEST build/res.zip --java build --proguard build/aapt.pro \
  --min-sdk-version $MIN --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME"
javac -encoding UTF-8 -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR:$BT/core-lambda-stubs.jar" \
  -classpath "$(ls libs/*.jar | tr '\n' ':')" -d build/classes $(find src build/me -name '*.java')
java -cp "$BT/lib/d8.jar" com.android.tools.r8.R8 --release --lib "$JAR" --min-api $MIN --pg-conf keep.pro --pg-conf build/aapt.pro \
  --output build/dex $(find build/classes -name '*.class') libs/*.jar
(cd build/dex && zip -q ../app.apk classes*.dex)
(cd build && zip -qr app.apk lib)
"$BT/zipalign" -f -p 4 build/app.apk build/aligned.apk
"$BT/apksigner" sign --ks "$KEYS/jtvx-release.jks" --ks-pass "file:$KEYS/jtvx-release.pass" --v4-signing-enabled false --out "$OUT" build/aligned.apk
echo "built $(pwd)/$OUT"
