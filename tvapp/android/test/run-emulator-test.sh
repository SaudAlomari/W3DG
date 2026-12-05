#!/bin/bash
# CI emulator test for the TV app. Run by .github/workflows/tvapp.yml inside
# a booted emulator. Writes everything to $OUT (screenshots + log).
APK="$1"; OUT="$2"; mkdir -p "$OUT"
exec > >(tee "$OUT/script.log") 2>&1
set -x
ready() {  # until Android's services answer (adb root can restart them)
  for i in $(seq 1 90); do
    adb shell pm path android 2>/dev/null | grep -q package: && [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && return
    sleep 5
  done
}
HERE="$(cd "$(dirname "$0")" && pwd)"
PKG=io.github.saudalomari.w3dg
log() { echo "$*" | tee -a "$OUT/result.txt"; }
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }

ready; adb root; sleep 10; adb wait-for-device; ready; sleep 20
adb logcat -G 16M
adb shell settings put global stay_on_while_plugged_in 7
adb shell input keyevent WAKEUP
adb install -r "$APK" || { log "INSTALL FAILED"; exit 1; }
log "installed: $(adb shell pm path $PKG)"
log "leanback launcher entry: $(adb shell cmd package query-activities -a android.intent.action.MAIN -c android.intent.category.LEANBACK_LAUNCHER | grep -c $PKG)"

# 1) The real game page.
adb shell am start -W -n $PKG/.MainActivity
sleep 25; shot 1_game
log "game resumed: $(adb shell dumpsys activity activities | grep -m1 -E 'ResumedActivity|topResumedActivity')"

# 2) The gamepad test page, served from the runner on localhost.
(cd "$HERE" && rm -f report.log && python3 server.py) &
SERVER=$!
sleep 2
adb reverse tcp:8000 tcp:8000
adb shell am force-stop $PKG
adb shell am start -W -n $PKG/.MainActivity --es url http://localhost:8000/padtest.html
sleep 8; shot 2_padtest_before
adb push "$HERE/pad.json" /data/local/tmp/pad.json
adb shell "uinput - < /data/local/tmp/pad.json" > "$OUT/uinput.txt" 2>&1 &
PAD=$!
sleep 9;  shot 3_after_buttons
sleep 3;  shot 4_sticks
wait $PAD
log "input devices: $(adb shell dumpsys input | grep -iE 'Xbox|Gamepad|Joystick' | head -5)"
log "still in app after pad B: $(adb shell dumpsys activity activities | grep -m1 -E 'ResumedActivity|topResumedActivity')"
log "--- page reports ---"
cat "$HERE/report.log" >> "$OUT/result.txt" 2>/dev/null
adb logcat -d -b main -b system -b crash > "$OUT/logcat.txt"
log "--- app key log ---"; grep " W3DG" "$OUT/logcat.txt" >> "$OUT/result.txt"
rm "$OUT/logcat.txt"  # too big to keep in the repo
kill $SERVER
cat "$OUT/result.txt"
