#!/bin/sh
# Build the isolated helper without joining Pro DJ Link.
set -eu
cd "$(dirname "$0")"
if ! command -v javac >/dev/null 2>&1 || ! javac -version >/dev/null 2>&1; then
    echo "Install a JDK (Java 17 or later) to build the DJ Link bridge." >&2
    exit 1
fi

maven=${MVN:-mvn}
if ! command -v "$maven" >/dev/null 2>&1; then
    # Keep the optional build tool local to this build, and check its digest before extraction.
    cache=$(mktemp -d "${TMPDIR:-/tmp}/disco-maven.XXXXXXXX")
    trap 'rm -rf "$cache"' EXIT
    curl -fsSL --retry 2 -o "$cache/maven.tar.gz" \
      https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.tar.gz
    expected=a555254d6b53d267965a3404ecb14e53c3827c09c3b94b5678835887ab404556bfaf78dcfe03ba76fa2508649dca8531c74bca4d5846513522404d48e8c4ac8b
    actual=$(shasum -a 512 "$cache/maven.tar.gz" | cut -d ' ' -f1)
    [ "$actual" = "$expected" ] || { echo "Maven checksum mismatch" >&2; exit 1; }
    tar -xzf "$cache/maven.tar.gz" -C "$cache"
    maven="$cache/apache-maven-3.9.9/bin/mvn"
fi

"$maven" -q -Dmaven.repo.local="${BRIDGE_M2:-$PWD/.m2}" clean package
java -jar target/bridge.jar --self-test >/dev/null
out=../../release/track-intel/bridge
mkdir -p "$out/lib"
cp target/lib/*.jar "$out/lib/"
cp target/bridge.jar "$out/"
java -jar "$out/bridge.jar" --self-test >/dev/null
echo "Built release/track-intel/bridge/bridge.jar and lib/"
