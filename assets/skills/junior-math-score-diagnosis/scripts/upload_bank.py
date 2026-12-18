#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把错题库整理成上传目录，并调用 nas_upload.mjs 上传到学校 NAS。

用法：
    python upload_bank.py --bank 错题库 --exam 2026秋第一次月考 [--user 账号 --pass 密码] [--dry-run]

退出码：0 成功；2 需要登录（未提供账号密码）；3 账号或密码错误；其他为脚本错误。
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from datetime import datetime

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
GRADES = ("七年级", "八年级", "九年级")


def build_stage(bank: str, exam: str) -> str:
    """整理上传目录：exam 非空时按 考试名/年级 分层，否则直接用年级错题库。"""
    stage = os.path.join(bank, "_upload", exam or "上传")
    if os.path.isdir(stage):
        shutil.rmtree(stage)
    os.makedirs(stage)
    for g in GRADES:
        src = os.path.join(bank, f"{g}错题库")
        if os.path.isdir(src):
            shutil.copytree(src, os.path.join(stage, f"{g}错题库"))
    ans = os.path.join(bank, "答案")
    if os.path.isdir(ans):
        shutil.copytree(ans, os.path.join(stage, "答案"))
    for name in ("错题库索引.xlsx",) + tuple(f"错题册-{g}.docx" for g in GRADES):
        p = os.path.join(bank, name)
        if os.path.isfile(p):
            shutil.copy2(p, stage)
    files = sum(len(fs) for _, _, fs in os.walk(stage))
    print(f"上传目录：{stage}（{files} 个文件）")
    return stage


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="上传错题库到学校 NAS")
    ap.add_argument("--bank", default=HERE, help="错题库根目录")
    ap.add_argument("--exam", default="", help="考试名（填了就在 NAS 上建同名文件夹）")
    ap.add_argument("--user")
    ap.add_argument("--pass", dest="password")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--keep-stage", action="store_true")
    a = ap.parse_args(argv)

    node = os.environ.get("NODE_BIN") or shutil.which("node") or r"D:\deepseek\resources\runtime\primary-runtime\dependencies\node\bin\node.exe"
    script = os.path.join(HERE, "nas_upload.mjs")
    if not os.path.isfile(script):
        print(f"缺少上传脚本：{script}", file=sys.stderr)
        return 1

    stage = build_stage(os.path.abspath(a.bank), a.exam)
    cmd = [node, script, "--src", stage]
    if a.exam:
        cmd += ["--exam", a.exam]
    if a.user:
        cmd += ["--user", a.user]
    if a.password:
        cmd += ["--pass", a.password]
    if a.dry_run:
        cmd.append("--dry-run")

    env = dict(os.environ)
    if a.user:
        env["NAS_USER"] = a.user
    if a.password:
        env["NAS_PASS"] = a.password

    proc = subprocess.run(cmd, env=env)
    code = proc.returncode
    target = f"学校错题库/{a.exam}/" if a.exam else "学校错题库/"
    if code == 2:
        print("\n⚠ NAS 未登录：请提供账号和密码后重试，例如：")
        print(f'   python upload_bank.py --bank "{a.bank}" --user 账号 --pass 密码')
        print("   也可先手动在浏览器登录一次，脚本会复用会话。")
    elif code == 3:
        print("\n⚠ NAS 登录失败：账号或密码错误（errno 131072），请核对后重试。")
    elif code == 0 and not a.dry_run:
        print(f"\n✅ 已上传到 NAS：{target}")
    if not a.keep_stage and code == 0:
        pass  # 保留 _upload 目录，便于下次覆盖上传
    return code


if __name__ == "__main__":
    sys.exit(main())
