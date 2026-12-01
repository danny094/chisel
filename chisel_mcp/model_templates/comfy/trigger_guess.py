# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Guess a LoRA's trigger word from its training captions (kohya metadata, no internet).

kohya stores how often each caption piece occurred (ss_tag_frequency, one group per dataset folder; captions are
split at commas). A trigger is in (nearly) every caption of its folder: either as its own tag ("toon", "v3rd",
"bg3exturn") or as the first word of a sentence caption ("3dstylized a small island ..."). Only a guess: the viewer
marks it as such, the person can correct it, Civitai can confirm it."""
import json
import re
from collections import Counter

# words that start captions or tags without being a trigger
COMMON = set("""a an the and or with without in on of at to for from by as is it its this that these those which while
set giving ensuring showcasing featuring featured showing shows show depicting depicted displaying image picture photo
render illustration view simple no solo 1girl 1boy girl boy man woman person people object background white black gray
grey dark light high best quality masterpiece detailed highly very small large big one two three top side front back
left right full close up there here has have""".split())


def _groups(meta):
    try:
        freq = json.loads(meta.get("ss_tag_frequency") or "{}")
    except ValueError:
        return {}
    out = {}
    for folder, tags in (freq or {}).items():
        counts = Counter()
        for tag, n in (tags or {}).items():
            tag = tag.strip()
            if tag:
                try:
                    counts[tag] += int(n)
                except (TypeError, ValueError):
                    pass
        if counts:
            out[folder] = counts
    return out


def _wordlike(text, max_words=3):
    words = text.split()
    return (0 < len(words) <= max_words and len(text) <= 40 and words[0].lower() not in COMMON
            and not re.search(r"[.!?:;]", text) and re.search(r"[a-zA-Z]", text))


def guess(meta, limit=3):
    """Up to `limit` likely trigger words, best first; [] when the file says nothing usable."""
    found = []

    def add(word):
        if word and word.lower() not in (w.lower() for w in found):
            found.append(word)

    for folder, counts in _groups(meta).items():
        top = max(counts.values())
        # kohya folders are named "<repeats>_<trigger> [class]": that name, when the captions really use it
        name = re.sub(r"^\d+_", "", folder).strip()
        if name and counts.get(name, 0) >= max(1, 0.5 * top) and _wordlike(name):
            add(name)
        # a short tag in (nearly) every caption of this folder (with few distinct tags also a short phrase;
        # sentence captions repeat almost nothing, so a tag counted only once or twice there says nothing)
        if top >= 5 or len(counts) <= 3:
            for tag, n in counts.most_common(6):
                if n >= 0.8 * top and _wordlike(tag) and (len(counts) <= 10 or len(tag.split()) == 1):
                    add(tag)
        # sentence captions: the word nearly every first sentence starts with
        firsts = Counter()
        for tag, n in counts.items():
            first = tag.split()[0]
            if len(tag.split()) > 3:
                firsts[first] += n
        if firsts:
            ranked = [(w, n) for w, n in firsts.most_common(8) if w.lower() not in COMMON]
            if ranked and ranked[0][1] >= 5:
                runner_up = ranked[1][1] if len(ranked) > 1 else 0
                if ranked[0][1] >= 2 * runner_up:
                    add(ranked[0][0])
    return found[:limit]
