class Account:
    def __init__(self, name: str, balance: float = 0.0) -> None:
        self.name = name
        self.balance = balance

    def credit(self, amount: float) -> None:
        self.balance += amount


class Ledger:
    def __init__(self) -> None:
        self._accounts: dict[str, Account] = {}

    def open(self, name: str) -> Account:
        account = Account(name)
        self._accounts[name] = account
        return account

    def total(self) -> int:
        total = 0.0
        for account in self._accounts.values():
            total += account.balance
        return total
