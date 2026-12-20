def squared(n: int) -> int:
    return n * n


def total(values: list[int]) -> int:
    return sum(squared(v) for v in values)


def main() -> None:
    result: str = total([1, 2, 3])
    print(result)
