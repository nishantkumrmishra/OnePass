#[cfg(target_os = "windows")]
mod imp {
    use std::ptr;
    use windows::core::HSTRING;
    use windows::Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    };
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = CRYPT_INTEGER_BLOB {
            cbData: plaintext.len() as u32,
            pbData: plaintext.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let desc = HSTRING::from("OnePass Local Quick-Unlock Key");
        unsafe {
            CryptProtectData(
                &mut input,
                &desc,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
            .map_err(|e| format!("DPAPI protect failed: {e}"))?;

            if output.pbData.is_null() || output.cbData == 0 {
                return Err("DPAPI protect returned empty buffer".to_string());
            }
            let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
            let result = slice.to_vec();
            let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
            Ok(result)
        }
    }

    pub fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = CRYPT_INTEGER_BLOB {
            cbData: ciphertext.len() as u32,
            pbData: ciphertext.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        unsafe {
            CryptUnprotectData(
                &mut input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
            .map_err(|e| format!("DPAPI unprotect failed: {e}"))?;

            if output.pbData.is_null() || output.cbData == 0 {
                return Err("DPAPI unprotect returned empty buffer".to_string());
            }
            let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
            let result = slice.to_vec();
            let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
            Ok(result)
        }
    }

    pub fn is_hello_available() -> bool {
        let Ok(op) = UserConsentVerifier::CheckAvailabilityAsync() else {
            return false;
        };
        match op.join() {
            Ok(avail) => avail == UserConsentVerifierAvailability::Available,
            Err(_) => false,
        }
    }

    pub fn request_hello_verification(message: &str) -> Result<(), String> {
        if !is_hello_available() {
            return Err("Windows Hello is not configured on this device".to_string());
        }
        let msg = HSTRING::from(message);
        let op = UserConsentVerifier::RequestVerificationAsync(&msg)
            .map_err(|e| format!("Failed to start Windows Hello prompt: {e}"))?;
        let res = op
            .join()
            .map_err(|e| format!("Windows Hello verification failed: {e}"))?;
        if res == UserConsentVerificationResult::Verified {
            Ok(())
        } else if res == UserConsentVerificationResult::Canceled {
            Err("Windows Hello verification was canceled".to_string())
        } else {
            Err("Windows Hello verification was not accepted".to_string())
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub fn dpapi_protect(_plaintext: &[u8]) -> Result<Vec<u8>, String> {
        Err("DPAPI is only supported on Windows".to_string())
    }

    pub fn dpapi_unprotect(_ciphertext: &[u8]) -> Result<Vec<u8>, String> {
        Err("DPAPI is only supported on Windows".to_string())
    }

    pub fn is_hello_available() -> bool {
        false
    }

    pub fn request_hello_verification(_message: &str) -> Result<(), String> {
        Err("Windows Hello is only supported on Windows".to_string())
    }
}

pub use imp::{dpapi_protect, dpapi_unprotect, is_hello_available, request_hello_verification};
