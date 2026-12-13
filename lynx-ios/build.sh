#!/usr/bin/env bash
# Builds LYNX SHARE (https://github.com/Ka1-S/LYNX-SHARE, AGPL-3.0) for iOS as an unsigned .ipa.
# Runs on a macOS runner with Xcode: lynx-ios/build.sh <out-dir>
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$PWD/out}"
work="${WORK_DIR:-$PWD/work}"
config="${LYNX_CONFIG:-Release}"
sdk="${LYNX_SDK:-iphoneos}" # iphoneos (the .ipa) or iphonesimulator (an .app for the Simulator test)
commit="$(tr -d '[:space:]' < "$here/LYNX_COMMIT")"
mkdir -p "$out" "$work"
out="$(cd "$out" && pwd)"   # absolute: the packaging step runs in $work
work="$(cd "$work" && pwd)"

# 1. LYNX's sources at the pinned commit, with the iOS patches
if [[ ! -d "$work/lynx/.git" ]]; then
    git init -q "$work/lynx"
    git -C "$work/lynx" remote add origin https://github.com/Ka1-S/LYNX-SHARE.git
fi
git -C "$work/lynx" fetch -q --depth 1 origin "$commit"
git -C "$work/lynx" checkout -q --force FETCH_HEAD
git -C "$work/lynx" clean -qfdx
for p in "$here"/patches/*.patch; do
    echo "applying $(basename "$p")"
    git -C "$work/lynx" apply --whitespace=nowarn "$p"
done

# 2. configure (Xcode project for iOS, no signing)
# (Xcode ignores CMake's compiler launchers: clang is wrapped through the CC / CXX build settings instead)
launcher=()
if command -v ccache > /dev/null; then
    wrap="$work/ccache-bin"
    mkdir -p "$wrap"
    clang="$(xcrun -f clang)"
    clangxx="$(xcrun -f clang++)"
    printf '#!/bin/sh\nexec ccache "%s" "$@"\n' "$clang" > "$wrap/clang"
    printf '#!/bin/sh\nexec ccache "%s" "$@"\n' "$clangxx" > "$wrap/clang++"
    chmod +x "$wrap/clang" "$wrap/clang++"
    launcher=(-DCMAKE_XCODE_ATTRIBUTE_CC="$wrap/clang" -DCMAKE_XCODE_ATTRIBUTE_CXX="$wrap/clang++"
              -DCMAKE_XCODE_ATTRIBUTE_LD="$clang" -DCMAKE_XCODE_ATTRIBUTE_LDPLUSPLUS="$clangxx")
fi
cmake -S "$work/lynx" -B "$work/lynx/build" -G Xcode \
    -DCMAKE_SYSTEM_NAME=iOS \
    -DCMAKE_OSX_SYSROOT="$sdk" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0 \
    -DCMAKE_OSX_ARCHITECTURES=arm64 \
    -DLYNX_BUILD_TESTS=OFF -DLYNX_BUILD_TOOLS=OFF -DLYNX_LTO=OFF \
    -DLYNX_IOS_BUILD_ID="${GITHUB_SHA:-}" \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_REQUIRED=NO \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGN_IDENTITY="" \
    -DCMAKE_XCODE_ATTRIBUTE_DEVELOPMENT_TEAM="" \
    "${launcher[@]}"

# 3. build (keep going after errors, so one run lists every failing file)
defaults write com.apple.dt.Xcode IDEBuildingContinueBuildingAfterErrors -bool YES || true
set +e
xcodebuild -project "$work/lynx/build/LYNX.xcodeproj" -target LYNX -configuration "$config" \
    -sdk "$sdk" -arch arm64 -jobs "$(sysctl -n hw.ncpu)" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
    COMPILER_INDEX_STORE_ENABLE=NO build > "$out/build.log" 2>&1
status=$?
set -e
grep -E '(error|fatal error):' "$out/build.log" | sort -u > "$out/errors.txt" || true
if [[ $status -ne 0 ]]; then
    echo "::error::xcodebuild failed ($(wc -l < "$out/errors.txt") distinct errors)"
    head -200 "$out/errors.txt"
    tail -60 "$out/build.log"
    exit $status
fi

# 4. package the unsigned .ipa
app="$(find "$work/lynx/build" -type d -name 'LYNX.app' -path "*${config}*" | head -1)"
[[ -n "$app" ]] || { echo "::error::LYNX.app not found"; exit 1; }
echo "$app" > "$out/app-path.txt"
if [[ "$sdk" != iphoneos ]]; then
    echo "built $app"
    exit 0
fi
rm -rf "$work/Payload"
mkdir -p "$work/Payload"
cp -R "$app" "$work/Payload/"
(cd "$work" && rm -f "$out/LYNX-iOS.ipa" && zip -qry "$out/LYNX-iOS.ipa" Payload)
echo "built $out/LYNX-iOS.ipa ($(du -h "$out/LYNX-iOS.ipa" | cut -f1))"
