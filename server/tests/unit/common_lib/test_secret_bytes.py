import copy
import pickle

import pytest

from common_lib.secret_bytes import SecretBytes, SecretWipedError


def test_secret_bytes_never_show_their_content() -> None:
    secret = SecretBytes(b"api_key = 'abc'")
    assert "abc" not in repr(secret)
    assert "abc" not in str(secret)
    assert secret.reveal() == b"api_key = 'abc'"
    secret.wipe()
    assert repr(secret) == "<SecretBytes wiped>"
    assert secret.is_zeroed()
    with pytest.raises(SecretWipedError):
        secret.reveal()
    for copy_it in (copy.copy, copy.deepcopy, pickle.dumps):
        with pytest.raises(TypeError):
            copy_it(SecretBytes(b"x"))
