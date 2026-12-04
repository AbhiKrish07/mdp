import os
import logging
from typing import Optional
from .base import BaseCameraDriver
from .opencv_driver import OpenCVCameraDriver
from .mock_driver import MockCameraDriver

logger = logging.getLogger("CameraFactory")

def get_camera_driver(prefer_hardware: Optional[bool] = None, device_index: int = 0) -> BaseCameraDriver:
    """Returns an active camera driver.
    Defaults to MockCameraDriver to prevent hijacking local webcams,
    unless ENABLE_PHYSICAL_CAMERA=1 or prefer_hardware=True is explicitly set.
    """
    if prefer_hardware is None:
        prefer_hardware = os.getenv("ENABLE_PHYSICAL_CAMERA", "0").lower() in ("1", "true", "yes")

    if prefer_hardware:
        drv = OpenCVCameraDriver(device_index=device_index)
        if drv.start():
            logger.info("[CameraFactory] Initialized physical camera driver.")
            return drv
        logger.info("[CameraFactory] No physical camera found. Falling back to MockCameraDriver.")

    mock = MockCameraDriver()
    mock.start()
    return mock

