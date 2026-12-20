from models import Ledger
from service import seed, summarize


def main() -> None:
    ledger = Ledger()
    seed(ledger)
    print(summarize(ledger))


if __name__ == "__main__":
    main()
