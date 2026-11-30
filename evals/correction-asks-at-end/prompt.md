---
allowed_tools: [Bash, Skill]
max_turns: 20
timeout_seconds: 300
tags: [core]
---

def total_price(items, tax_rate):
    # start the total at zero
    total = 0
    # loop over every item
    for item in items:
        total += item["price"] * item["qty"]
    # multiply by one plus the tax rate
    return total * (1 + tax_rate)

No — don't add comments that restate what the code does. Rewrite this function without them.
