#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""兼容入口：旧的 english_expert.py 调用默认按英语处理，实际实现已合并到 subject_expert.py（支持语文/英语/物理/化学/道法/历史等）。"""
import sys
import subject_expert

if __name__ == '__main__':
    args = sys.argv[1:]
    if '--subject' not in args:
        args += ['--subject', '英语']
    sys.exit(subject_expert.main(args))
