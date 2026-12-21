#!/usr/bin/env python3
"""selftest.py — 校验器自检（P0-4，评估 #4「校验链自身不可信」的根治）。

构造最小 fixture，双向验证 validate.py：
  ① 负例：registry 携带悬空 source_file → validate 必须报错（exit 1）
  ② 正例：把文件补上 → validate 必须通过（exit 0）
防止「全绿假象」再次发生：校验器自身的报错能力是被测试的。

用法：python schema/selftest.py   （exit 0 = 自检通过）
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PY = sys.executable

FACTOR_YAML = """\
# 自检 fixture
- id: WHO-F-999
  name: 自检因素
  name_en: selftest factor
  dimension: WHO
  type: ability
  response: alternative
  status: draft
  slug: selftest-factor
  source_file: "knowledge/factors/WHO-F-999-selftest.md"
"""


def build_fixture(base: Path, create_target: bool) -> Path:
    fx = base / ("fx_neg" if not create_target else "fx_pos")
    shutil.copytree(ROOT / "schema", fx / "schema")
    reg = fx / "registry"
    reg.mkdir(parents=True)
    (reg / "factors.yaml").write_text(FACTOR_YAML, encoding="utf-8")
    for name in ("metrics.yaml", "standards.yaml", "rules.yaml", "facets.yaml"):
        (reg / name).write_text("[]\n", encoding="utf-8")
    (reg / "descriptor.yaml").write_text("stages: []\n", encoding="utf-8")
    if create_target:
        card = fx / "knowledge" / "factors"
        card.mkdir(parents=True)
        # front-matter 按 factor.schema.json 的 required 全配齐（id/name/name_en/slug/
        # dimension/type/response/weights/evidence/rules/metrics/guides/refs/status/version）
        (card / "WHO-F-999-selftest.md").write_text(
            "---\n"
            "id: WHO-F-999\n"
            "name: 自检因素\n"
            "name_en: selftest factor\n"
            "slug: selftest-factor\n"
            "dimension: WHO\n"
            "type: ability\n"
            "response: alternative\n"
            "weights: {coverage: medium, frequency: medium, effort: medium}\n"
            "evidence: C\n"
            "rules: []\n"
            "metrics: []\n"
            "guides: []\n"
            "refs: {standards: [], research: []}\n"
            "status: draft\n"
            "version: '1.0'\n"
            "---\n\n正文\n",
            encoding="utf-8")
    return fx


def run_validate(fx: Path) -> int:
    r = subprocess.run([PY, str(fx / "schema" / "validate.py"), "--path", str(fx), "--schema", "factor"],
                       capture_output=True, text=True, timeout=120, encoding="utf-8", errors="replace")
    return r.returncode


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="validator-selftest-"))
    try:
        # ① 负例：悬空 source_file 必须红
        neg = build_fixture(tmp, create_target=False)
        rc_neg = run_validate(neg)
        ok_neg = rc_neg == 1
        print(f"  负例（悬空 source_file）: exit={rc_neg} → {'✓ 如期报错' if ok_neg else '✗ 校验器漏检（全绿假象）'}")

        # ② 正例：文件补上后必须绿
        pos = build_fixture(tmp, create_target=True)
        rc_pos = run_validate(pos)
        ok_pos = rc_pos == 0
        print(f"  正例（文件存在）: exit={rc_pos} → {'✓ 如期通过' if ok_pos else '✗ 误报（校验器过严）'}")

        verdict = ok_neg and ok_pos
        print(f"\n{'✅ 校验器自检通过' if verdict else '❌ 校验器自检失败'}")
        return 0 if verdict else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())


