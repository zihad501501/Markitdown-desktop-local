class AppError(Exception):
    """A failure with a message that is written for the person using the app."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message
