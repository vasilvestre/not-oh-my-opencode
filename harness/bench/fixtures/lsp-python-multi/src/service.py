from models import Ledger


def seed(ledger: Ledger) -> None:
    checking = ledger.open("checking")
    checking.credit(10.5)
    savings = ledger.open("savings")
    savings.credit(2.5)


def summarize(ledger: Ledger) -> str:
    value: str = ledger.total()
    return str(value)
