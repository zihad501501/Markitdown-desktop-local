"""Runs every test class in its own process, several at a time: python python/tests/run.py"""

import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))


def run(job):
    file, name = job
    done = subprocess.run([sys.executable, "-W", "ignore", os.path.join(HERE, file), name], capture_output=True, text=True, encoding="utf-8", errors="replace")
    return file, name, done.returncode, done.stderr


def main() -> int:
    jobs = []
    for file in sorted(f for f in os.listdir(HERE) if f.startswith("test_") and f.endswith(".py")):
        with open(os.path.join(HERE, file), encoding="utf-8") as handle:
            source = handle.read()
        jobs += [(file, name) for name in re.findall(r"^class (\w+)\(", source, re.M) if f"class {name}" in source and re.search(rf"class {name}\(.*?\n(?:    .*\n|\n)*?    def test_", source)]
    started, total, failed = time.time(), 0, 0
    with ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
        for file, name, code, output in pool.map(run, jobs):
            count = int((re.search(r"Ran (\d+) test", output) or [0, 0])[1])
            total += count
            skipped = re.search(r"skipped=\d+", output)
            print(f"{'ok    ' if code == 0 and count else 'FAILED'} {file} {name}: {count} tests {skipped[0] if skipped else ''}")
            if code or not count:
                failed += 1
                print(output)
    print(f"\n{total} tests in {time.time() - started:.0f} s, {failed} failing group(s)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
